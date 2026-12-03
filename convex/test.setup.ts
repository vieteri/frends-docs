/// <reference types="vite/client" />
// Test-only (Convex skips files with more than one dot). Module map for convex-test.
export const modules = import.meta.glob(["./**/*.ts", "./**/*.js", "!./**/*.*.ts", "!./**/*.*.js"]);
