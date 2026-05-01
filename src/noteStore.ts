import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import type { Note, NotesFile, PrId, PrInfo, ResolveResult } from './types';

export interface NewNoteInput {
  filePath: string;
  lineStart: number;
  lineEnd: number;
  anchorSnippet: string;
  text: string;
}

export class CorruptNotesFileError extends Error {
  constructor(public readonly filePath: string, cause: unknown) {
    super(`Corrupt notes file at ${filePath}: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'CorruptNotesFileError';
  }
}

export class NoteStore {
  constructor(private readonly baseDir: string) {
    fs.mkdirSync(baseDir, { recursive: true });
  }

  private filePathFor(pr: PrId): string {
    return path.join(this.baseDir, `${pr.owner}__${pr.repo}__${pr.number}.json`);
  }

  private read(pr: PrInfo): NotesFile {
    const f = this.filePathFor(pr);
    if (!fs.existsSync(f)) {
      return { pr, schemaVersion: 1, notes: [] };
    }
    const raw = fs.readFileSync(f, 'utf8');
    try {
      return JSON.parse(raw) as NotesFile;
    } catch (cause) {
      throw new CorruptNotesFileError(f, cause);
    }
  }

  private write(pr: PrInfo, file: NotesFile): void {
    const f = this.filePathFor(pr);
    fs.writeFileSync(f, JSON.stringify(file, null, 2), 'utf8');
  }

  list(pr: PrInfo): Note[] {
    return this.read(pr).notes;
  }

  addNote(pr: PrInfo, input: NewNoteInput): Note {
    const file = this.read(pr);
    file.pr = pr; // refresh title
    const now = new Date().toISOString();
    const note: Note = {
      id: randomUUID(),
      filePath: input.filePath,
      lineStart: input.lineStart,
      lineEnd: input.lineEnd,
      anchorSnippet: input.anchorSnippet,
      text: input.text,
      done: false,
      orphaned: false,
      createdAt: now,
      updatedAt: now
    };
    file.notes.push(note);
    this.write(pr, file);
    return note;
  }

  updateNote(pr: PrInfo, id: string, patch: Partial<Pick<Note, 'text' | 'lineStart' | 'lineEnd' | 'anchorSnippet' | 'done' | 'orphaned'>>): Note {
    const file = this.read(pr);
    const idx = file.notes.findIndex(n => n.id === id);
    if (idx < 0) throw new Error(`Note ${id} not found`);
    file.notes[idx] = { ...file.notes[idx], ...patch, updatedAt: new Date().toISOString() };
    this.write(pr, file);
    return file.notes[idx];
  }

  deleteNote(pr: PrInfo, id: string): void {
    const file = this.read(pr);
    file.notes = file.notes.filter(n => n.id !== id);
    this.write(pr, file);
  }

  toggleDone(pr: PrInfo, id: string): Note {
    const file = this.read(pr);
    const idx = file.notes.findIndex(n => n.id === id);
    if (idx < 0) throw new Error(`Note ${id} not found`);
    file.notes[idx] = { ...file.notes[idx], done: !file.notes[idx].done, updatedAt: new Date().toISOString() };
    this.write(pr, file);
    return file.notes[idx];
  }

  updatePrTitle(pr: PrInfo, title: string): void {
    const file = this.read(pr);
    file.pr = { ...pr, title };
    this.write(pr, file);
  }

  applyResolve(pr: PrInfo, id: string, result: ResolveResult): Note {
    if (result.kind === 'unchanged') {
      const cur = this.read(pr).notes.find(n => n.id === id);
      if (!cur) throw new Error(`Note ${id} not found`);
      return cur;
    }
    if (result.kind === 'relocated') {
      return this.updateNote(pr, id, {
        lineStart: result.lineStart,
        lineEnd: result.lineEnd,
        orphaned: false
      });
    }
    // orphaned
    return this.updateNote(pr, id, { orphaned: true });
  }
}

const WINDOW = 20;

export function resolveAnchor(
  fileLines: string[],
  lineStart: number,
  lineEnd: number,
  anchorSnippet: string
): ResolveResult {
  const trimmed = anchorSnippet.trim();
  const matches = (idx0: number) =>
    idx0 >= 0 && idx0 < fileLines.length && fileLines[idx0].trim() === trimmed;

  // 1. Original line still matches?
  if (matches(lineStart - 1)) return { kind: 'unchanged' };

  const range = lineEnd - lineStart;

  // 2. Window scan ±WINDOW lines (1-indexed)
  const winStart = Math.max(1, lineStart - WINDOW);
  const winEnd = Math.min(fileLines.length, lineStart + WINDOW);
  const winHits: number[] = [];
  for (let i = winStart; i <= winEnd; i++) {
    if (i === lineStart) continue; // step 1 already established this doesn't match
    if (fileLines[i - 1].trim() === trimmed) winHits.push(i);
  }
  if (winHits.length === 1) {
    const newStart = winHits[0];
    return { kind: 'relocated', lineStart: newStart, lineEnd: newStart + range };
  }

  // 3. Full-file scan
  const allHits: number[] = [];
  for (let i = 1; i <= fileLines.length; i++) {
    if (fileLines[i - 1].trim() === trimmed) allHits.push(i);
  }
  if (allHits.length === 1) {
    const newStart = allHits[0];
    return { kind: 'relocated', lineStart: newStart, lineEnd: newStart + range };
  }

  return { kind: 'orphaned' };
}
