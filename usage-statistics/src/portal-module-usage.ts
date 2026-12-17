import { formatPortalDate, isPortalConfigured, postModuleUsage } from './portal.js'
import { DRY_RUN, runQuery } from './util.js'
import type { PortalModuleType } from './portal.js'
import type { AppStore } from './types.js'

// The module_type in the source db, for each type in the portal
const MODULE_TYPES: [PortalModuleType, string][] = [
	['companion-connection', 'CONNECTION'],
	['companion-surface', 'SURFACE'],
]

export async function runPortalModuleUsage(store: AppStore): Promise<void> {
	if (!DRY_RUN && !isPortalConfigured()) {
		console.warn('Skipping portal module usage, PORTAL_URL and PORTAL_USAGE_SECRET are not set')
		return
	}

	// Decided once, so that a retry past midnight doesn't change the day
	const date = formatPortalDate(new Date())

	// One at a time, as the portal can deadlock when storing both at once
	for (const [moduleType, sourceType] of MODULE_TYPES) {
		await runQuery(`Portal usage ${moduleType}`, async () => {
			const rows: any[] = await store.srcDb.query(
				`
					SELECT
						km.module_name as module,
						COUNT(DISTINCT muls.user_id) as users
					FROM KnownModule km
					INNER JOIN ModuleUserLastSeen muls ON km.id = muls.module_id
					WHERE km.module_type = ?
						AND km.module_version = ''
						AND km.module_name != ''
						AND muls.last_seen >= DATE_SUB(CURRENT_DATE, INTERVAL 7 day)
					GROUP BY km.module_name
				`,
				[sourceType]
			)
			if (rows.length === 0) {
				console.warn(`No usage of any ${moduleType} modules, not sending to portal`)
				return
			}

			await postModuleUsage({
				source: 'COMPANION',
				moduleType,
				date,
				modules: rows.map((row) => ({ name: row.module, users: Number(row.users) })),
			})
		})
	}
}
