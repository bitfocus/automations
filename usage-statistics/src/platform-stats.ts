import { writeFile } from 'node:fs/promises'
import path from 'node:path'

import { CompanionPlatformStats, SatellitePlatformStats, StatsSamplePeriod } from './prisma/client.js'
import { DRY_RUN, runQuery } from './util.js'
import type { AppStore } from './types.js'

type PlatformStatsRow = Omit<CompanionPlatformStats | SatellitePlatformStats, 'id' | 'ts'>

interface PlatformStatsApp {
	/** Value of `app_name` in the User table */
	appName: string
	label: string
	/** Name used for collector output, such as dry-run files */
	name: string
	insert: (store: AppStore, data: PlatformStatsRow[]) => Promise<{ count: number }>
}

const COMPANION: PlatformStatsApp = {
	appName: 'companion',
	label: 'Platform Stats',
	name: 'platform-stats',
	insert: async (store, data) => store.prismaDest.companionPlatformStats.createMany({ data }),
}

const SATELLITE: PlatformStatsApp = {
	appName: 'satellite',
	label: 'Satellite Platform Stats',
	name: 'satellite-platform-stats',
	insert: async (store, data) => store.prismaDest.satellitePlatformStats.createMany({ data }),
}

function translateResults(stats: any[], type: StatsSamplePeriod): PlatformStatsRow[] {
	const groupedStats: Record<string, number> = {}

	for (const { users, os_platform, os_release } of stats) {
		let releaseGroup: string

		if (os_platform === 'linux') {
			// Extract version prefix in the form X.Y for Linux only
			const match = os_release.match(/^(\d+\.\d+)/)
			releaseGroup = match ? match[1] : os_release
		} else {
			// For other platforms, use the full release string
			releaseGroup = os_release
		}

		const key = `${os_platform}:${releaseGroup}`

		if (!groupedStats[key]) {
			groupedStats[key] = 0
		}
		groupedStats[key] += Number(users)
	}

	return Object.entries<number>(groupedStats).map(([key, user_count]) => {
		const [platform, release_group] = key.split(':')
		return {
			type,
			platform,
			release_group,
			user_count,
		}
	})
}

function formatQuery(app: PlatformStatsApp, interval: string) {
	return `SELECT COUNT(*) users, os_platform, os_release FROM \`User\` WHERE app_name = '${app.appName}' AND updatedAt >= DATE_SUB(CURRENT_DATE, interval ${interval}) GROUP BY os_platform, os_release;`
}

async function writeData(store: AppStore, app: PlatformStatsApp, stats: any[], type: StatsSamplePeriod) {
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

async function runPlatformStatsFor(store: AppStore, app: PlatformStatsApp): Promise<void> {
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

export async function runPlatformStats(store: AppStore): Promise<void> {
	await runPlatformStatsFor(store, COMPANION)
}

export async function runSatellitePlatformStats(store: AppStore): Promise<void> {
	await runPlatformStatsFor(store, SATELLITE)
}
