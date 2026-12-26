import type { ColumnDefinitions, MigrationBuilder } from 'node-pg-migrate';

export const shorthands: ColumnDefinitions | undefined = undefined;

/**
 * Live classes held in the LMS itself: `meeting_url` is null for those. A
 * link still means the class is on an outside service. The CHECK on the link
 * passes for null.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`ALTER TABLE live_classes ALTER COLUMN meeting_url DROP NOT NULL;`);
}

/** Fails while in-app classes exist: they have no link to put back. */
export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`ALTER TABLE live_classes ALTER COLUMN meeting_url SET NOT NULL;`);
}
