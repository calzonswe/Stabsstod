// Where attachment bytes live (ATTACHMENTS_DIR/<sha256>). One definition for
// the upload/download routes and the archive export, so they can never look
// in different places (B12 fix round 1). Read at call time so tests can point
// it elsewhere. In Docker the compose files set ATTACHMENTS_DIR=/data/attachments
// (a named volume); the default only applies when running outside Docker.

import { join, resolve } from 'node:path';

export function defaultAttachmentsDir(): string {
  return resolve(process.env.ATTACHMENTS_DIR ?? join(process.cwd(), 'data', 'attachments'));
}
