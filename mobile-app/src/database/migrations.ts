import { schemaMigrations, addColumns } from '@nozbe/watermelondb/Schema/migrations';

/**
 * WatermelonDB Migration Chain
 *
 * IMPORTANT: This file was reset to an empty migration list because:
 *   1. No production users or existing mobile databases exist.
 *   2. The prior migration chain (v2–v5) had critical defects including
 *      missing createTable steps and addColumns referencing non-existent tables.
 *   3. A clean slate at schema version 1 is safer than patching a broken chain.
 *
 * HOW MIGRATIONS WORK:
 *   - Fresh installs: WatermelonDB creates all tables directly from schema.ts.
 *     Migrations are NOT executed on fresh installs.
 *   - Upgrades: When schema.version is incremented, WatermelonDB runs migration
 *     steps sequentially from the device's stored version to the new target version.
 *
 * WHEN TO ADD MIGRATIONS:
 *   After the first production release, any schema change (new table, new column,
 *   new index) MUST be accompanied by:
 *     1. The change in schema.ts (with an incremented version number)
 *     2. A corresponding migration step here with `toVersion: <new version>`
 *
 * RULES FOR FUTURE MIGRATIONS:
 *   - Never use an empty migration step (toVersion with steps: [])
 *   - Always use createTable before addColumns for new tables
 *   - Always set isOptional: true on new columns to avoid NOT NULL failures
 *   - Never rename or drop columns (SQLite does not support this safely)
 *   - Test every migration path before release
 */
export const migrations = schemaMigrations({
    migrations: [
        {
            // 2026-12-24: volume / slab discounts and bundle prices (promotion rule parameters)
            toVersion: 2,
            steps: [
                addColumns({
                    table: 'promotions',
                    columns: [{ name: 'rule_config', type: 'string', isOptional: true }],
                }),
            ],
        },
    ],
});
