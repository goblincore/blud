// src/lab/sdf-zombie/blob-parse.ts
//
// Public .blob tokenizer and document parser, including numeric argument diagnostics.
// See blob-parse/README.md for ownership and focused checks.

export type { TokenizedLines } from './blob-parse/tokens';
export { tokenize } from './blob-parse/tokens';
export { numArg } from './blob-parse/arguments';
export { parseBlob } from './blob-parse/document';
