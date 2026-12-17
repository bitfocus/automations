import { isPortalEnabled, sendQueriedUsage } from './portal.js'
import { runQuery } from './util.js'
import type { AppStore } from './types.js'

/**
 * Send the usage of each surface module to the developer portal.
 * Connections are sent by the modules collector, as it already has their usage
 */
export async function runPortalSurfaceUsage(store: AppStore): Promise<void> {
	if (!isPortalEnabled()) return

	let rows: any[] = []
	await runQuery('Surface modules 7day', async () => {
		rows = await store.srcDb.query(`
			SELECT
				km.module_name as module,
				COUNT(DISTINCT muls.user_id) as users,
				CAST(CURRENT_DATE AS CHAR) as date
			FROM KnownModule km
			INNER JOIN ModuleUserLastSeen muls ON km.id = muls.module_id
			WHERE km.module_type = 'SURFACE'
				AND km.module_version = ''
				AND muls.last_seen >= DATE_SUB(CURRENT_DATE, INTERVAL 7 day)
			GROUP BY km.module_name
		`)
	})

	await sendQueriedUsage('companion-surface', rows)
}
