import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import type { Note, NotesFile, PrId, PrInfo } from './types';

export interface NewNoteInput {
  filePath: string;
  lineStart: number;
  lineEnd: number;
  anchorSnippet: string;
  text: string;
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
    return JSON.parse(raw) as NotesFile;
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
}
