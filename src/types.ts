export interface PrId {
  owner: string;
  repo: string;
  number: number;
}

export interface PrInfo extends PrId {
  title: string;
}

export interface Note {
  id: string;
  filePath: string;       // relative to repo root, posix-style separators
  lineStart: number;      // 1-indexed
  lineEnd: number;        // 1-indexed, inclusive
  anchorSnippet: string;  // trimmed text of lineStart at creation time
  text: string;
  done: boolean;
  orphaned: boolean;
  createdAt: string;      // ISO 8601 UTC
  updatedAt: string;      // ISO 8601 UTC
}

export interface NotesFile {
  pr: PrInfo;
  schemaVersion: 1;
  notes: Note[];
}

export type ResolveResult =
  | { kind: 'unchanged' }
  | { kind: 'relocated'; lineStart: number; lineEnd: number }
  | { kind: 'orphaned' };
