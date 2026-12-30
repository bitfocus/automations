import { writeFile } from 'node:fs/promises'
import path from 'node:path'

import { CompanionPlatforms, SatellitePlatforms, StatsSamplePeriod } from './prisma/client.js'
import { DRY_RUN, runQuery } from './util.js'
import type { AppStore } from './types.js'

type PlatformRow = Omit<CompanionPlatforms | SatellitePlatforms, 'id' | 'ts'>

interface PlatformsApp {
	/** Value of `app_name` in the User table */
	appName: string
	label: string
	/** Name used for collector output, such as dry-run files */
	name: string
	insert: (store: AppStore, data: PlatformRow[]) => Promise<{ count: number }>
}

const COMPANION: PlatformsApp = {
	appName: 'companion',
	label: 'Platforms',
	name: 'platforms',
	insert: async (store, data) => store.prismaDest.companionPlatforms.createMany({ data }),
}

const SATELLITE: PlatformsApp = {
	appName: 'satellite',
	label: 'Satellite Platforms',
	name: 'satellite-platforms',
	insert: async (store, data) => store.prismaDest.satellitePlatforms.createMany({ data }),
}

function translateResults(stats: any[], type: StatsSamplePeriod): PlatformRow[] {
	return stats.map(({ users, os_platform, os_arch }) => ({
		type,
		platform: os_platform,
		arch: os_arch,
		user_count: Number(users) || 0,
	}))
}

function formatQuery(app: PlatformsApp, interval: string) {
	return `SELECT COUNT(*) users, os_platform, os_arch FROM \`User\` WHERE app_name = '${app.appName}' AND updatedAt >= DATE_SUB(CURRENT_DATE, interval ${interval}) GROUP BY os_platform, os_arch;`
}

async function writeData(store: AppStore, app: PlatformsApp, stats: any[], type: StatsSamplePeriod) {
	const data = translateResults(stats, type)

	if (DRY_RUN) {
		await writeFile(
			path.join(import.meta.dirname, `../dry-run/${app.name}-${type}.json`),
			JSON.stringify(data, null, 2)
		)
	} else {
		const res = await app.insert(store, data)
		console.log(`Inserted ${res.count} records for ${app.name} ${type}`)
	}
}

async function runPlatformsFor(store: AppStore, app: PlatformsApp): Promise<void> {
	await Promise.all([
		runQuery(`${app.label} 30day`, async () => {
			const rows = await store.srcDb.query(formatQuery(app, '30 day'))
			await writeData(store, app, rows, StatsSamplePeriod.day30)
		}),
		runQuery(`${app.label} 7day`, async () => {
			const rows = await store.srcDb.query(formatQuery(app, '7 day'))
			await writeData(store, app, rows, StatsSamplePeriod.day7)
		}),
		runQuery(`${app.label} 1day`, async () => {
			const rows = await store.srcDb.query(formatQuery(app, '24 hour'))
			await writeData(store, app, rows, StatsSamplePeriod.day1)
		}),
	])
}

export async function runPlatforms(store: AppStore): Promise<void> {
	await runPlatformsFor(store, COMPANION)
}

export async function runSatellitePlatforms(store: AppStore): Promise<void> {
	await runPlatformsFor(store, SATELLITE)
}
