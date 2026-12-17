import { writeFile } from 'node:fs/promises'
import path from 'node:path'

import { sendQueriedUsage } from './portal.js'
import { CompanionModules, StatsSamplePeriod } from './prisma/client.js'
import { DRY_RUN, runExclusive, runQuery } from './util.js'
import type { PortalModuleType } from './portal.js'
import type { AppStore } from './types.js'

type ModuleRow = Omit<CompanionModules, 'id' | 'ts'>

interface ModuleTypeInfo {
	/** Used in logs and dry-run filenames */
	label: string
	/** The module_type in the source db */
	sourceType: string
	portalType: PortalModuleType
	insert: (store: AppStore, data: ModuleRow[]) => Promise<{ count: number }>
}

const CONNECTIONS: ModuleTypeInfo = {
	label: 'Modules',
	sourceType: 'CONNECTION',
	portalType: 'companion-connection',
	insert: async (store, data) => store.prismaDest.companionModules.createMany({ data }),
}

const SURFACES: ModuleTypeInfo = {
	label: 'Surface Modules',
	sourceType: 'SURFACE',
	portalType: 'companion-surface',
	insert: async (store, data) => store.prismaDest.companionSurfaceModules.createMany({ data }),
}

function formatQuery(interval: string) {
	return `
		SELECT 
			km.module_name as module,
			COUNT(DISTINCT muls.user_id) as users,
			CAST(CURRENT_DATE AS CHAR) as date
		FROM KnownModule km
		INNER JOIN ModuleUserLastSeen muls ON km.id = muls.module_id
		WHERE km.module_type = ?
			AND km.module_version = ''
			AND muls.last_seen >= DATE_SUB(CURRENT_DATE, INTERVAL ${interval})
		GROUP BY km.module_name
	`
}

async function collectModules(store: AppStore, info: ModuleTypeInfo): Promise<void> {
	const allModules: any[] = await runExclusive(async () =>
		store.srcDb.query(
			`
				SELECT module_name as module
				FROM KnownModule
				WHERE module_type = ?
					AND module_version = ''
				GROUP BY module_name
			`,
			[info.sourceType]
		)
	)

	function convertModules(stats: any[], type: StatsSamplePeriod): ModuleRow[] {
		const statsMap = new Map<string, number>()
		for (const stat of stats) {
			statsMap.set(stat.module, Number(stat.users))
		}

		return allModules
			.filter((m) => !!m.module)
			.map(
				(m) =>
					({
						type,
						module: m.module,
						user_count: statsMap.get(m.module) ?? 0,
					}) satisfies ModuleRow
			)
	}

	async function writeData(stats: any[], type: StatsSamplePeriod) {
		const data = convertModules(stats, type)

		if (DRY_RUN) {
			const name = info.label.toLowerCase().replaceAll(' ', '-')
			await writeFile(
				path.join(import.meta.dirname, `../dry-run/${name}-${type}.json`),
				JSON.stringify(data, null, 2)
			)
		} else {
			const res = await info.insert(store, data)
			console.log(`Inserted ${res.count} records for ${info.label.toLowerCase()} ${type}`)
		}
	}

	let rows7day: any[] = []
	await Promise.all([
		runQuery(`${info.label} 30day`, async () => {
			const rows = await store.srcDb.query(formatQuery('30 day'), [info.sourceType])
			await writeData(rows, StatsSamplePeriod.day30)
		}),
		runQuery(`${info.label} 7day`, async () => {
			const rows = await store.srcDb.query(formatQuery('7 day'), [info.sourceType])
			await writeData(rows, StatsSamplePeriod.day7)
			rows7day = rows
		}),
		runQuery(`${info.label} 1day`, async () => {
			const rows = await store.srcDb.query(formatQuery('24 hour'), [info.sourceType])
			await writeData(rows, StatsSamplePeriod.day1)
		}),
	])

	await sendQueriedUsage(info.portalType, rows7day)
}

export async function runModules(store: AppStore): Promise<void> {
	await collectModules(store, CONNECTIONS)
}

export async function runSurfaceModules(store: AppStore): Promise<void> {
	await collectModules(store, SURFACES)
}
