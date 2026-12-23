/** Moves who wrote what into the past, for versions of Schmäh that record it. */
import type { SQL } from "bun";

export async function backdate(db: SQL, isNew: (key: string) => boolean) {
  const rows = await db`SELECT DISTINCT key FROM drafts WHERE project = 'hofladen'` as { key: string }[];
  const fresh = rows.map(row => row.key).filter(isNew);
  // Yesterday's release was translated overnight. The first one is three weeks old, and Resi has read it.
  await db`UPDATE drafts SET updated_at = now() - interval '21 hours' WHERE project = 'hofladen' AND origin = 'ai'`;
  await db`UPDATE drafts SET updated_at = now() - interval '21 days', checked_at = now() - interval '18 days', checked_by = 'Resi Wallner'
    WHERE project = 'hofladen' AND origin = 'ai' AND NOT (key IN ${db(fresh)}) AND concern IS DISTINCT FROM 'replaced'`;
  await db`UPDATE drafts SET updated_at = now() - interval '20 days', checked_at = now() - interval '20 days' WHERE project = 'hofladen' AND origin = 'human' AND locale = 'de-AT'`;
  await db`UPDATE drafts SET updated_at = now() - interval '2 days', checked_at = now() - interval '2 days' WHERE project = 'hofladen' AND origin = 'human' AND locale <> 'de-AT'`;
  await db`UPDATE drafts SET updated_at = now() - interval '9 days', checked_at = now() - interval '9 days' WHERE project = 'gipfelbuch'`;
  await db`UPDATE drafts SET updated_at = now() - interval '4 hours', checked_at = now() - interval '4 hours' WHERE project = 'werkstatt'`;
  // Only a few of the many first translations are worth showing as recent changes.
  await db`DELETE FROM text_changes WHERE before IS NULL AND origin <> 'ai' AND NOT (project = 'werkstatt' AND key IN ('tips.title', 'tips.chain.body')) AND NOT (project = 'hofladen' AND locale = 'de-AT-x-wien' AND key IN ('home.season.title', 'home.closed.title'))`;
  await db`UPDATE text_changes SET changed_at = now() - interval '2 days' WHERE project = 'hofladen'`;
  await db`UPDATE text_changes SET changed_at = now() - interval '4 hours' WHERE project = 'werkstatt'`;
  await db`UPDATE text_changes SET changed_at = now() - interval '21 days' WHERE project = 'hofladen' AND origin = 'ai'`;
  await db`UPDATE text_changes SET changed_at = now() - interval '21 hours' WHERE project = 'hofladen' AND origin = 'ai' AND (key IN ${db(fresh)} OR before IS NOT NULL)`;
  await db`UPDATE rejected_texts SET rejected_at = now() - interval '21 hours'`;
  await db`UPDATE project_connections SET synced_at = last_maintenance_at WHERE last_maintenance_at IS NOT NULL`;
}
