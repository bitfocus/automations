import { writeFile } from 'node:fs/promises'
import path from 'node:path'

import { CompanionUsers, SatelliteUsers, StatsSamplePeriod } from './prisma/client.js'
import { DRY_RUN, runQuery } from './util.js'
import type { AppStore } from './types.js'

type UserRow = Omit<CompanionUsers | SatelliteUsers, 'id' | 'ts'>

function translateCompanionResults(stats: any[], type: StatsSamplePeriod): UserRow[] {
	const regex = /^(\d+).(\d+).(\d+)/
	const stableRegex = /^(.+)\+(\d+)-stable-(.+)/

	// Translate some old release build versions to a unified format
	const aliases: Record<string, string | undefined> = {
		'2.1.0-47823d0-2493': '2.1.0-stable',
		'2.1.2-f4bcaf3-2679': '2.1.2-stable',
		'2.1.3-6b6820cd-2696': '2.1.3-stable',
		'2.1.4-b03d4f0f-2714': '2.1.4-stable',

		'2.2.0+3998-master-ccea40c7': '2.2.0-stable',
		'2.2.0+3998-unknown-ccea40c7': '2.2.0-stable',
		'2.2.0+3998-heads-v2.2.0-ccea40c7': '2.2.0-stable',

		'2.2.1+4443-v2-2.1-98594c92': '2.2.1-stable',
		'2.2.1+4443-unknown-98594c92': '2.2.1-stable',
		'2.2.1+4443-master-98594c92': '2.2.1-stable',

		'2.2.2+4454-v2-2.2-be663609': '2.2.2-stable',
		'2.2.2+4454-unknown-be663609': '2.2.2-stable',
		'2.2.2+4454-page-feedback-be663609': '2.2.2-stable',
		'2.2.2+4454-master-be663609': '2.2.2-stable',

		'2.2.3+4469-v2-2.3-82b174db': '2.2.3-stable',
		'2.2.3+4469-unknown-82b174db': '2.2.3-stable',
		'2.2.3+4469-stable-2.2-82b174db': '2.2.3-stable',
		'2.2.3+4469-master-82b174db': '2.2.3-stable',
		'2.2.3+1-master-82b174d': '2.2.3-stable',

		'2.3.0+4608-v2-3.0-2994a6d0': '2.3.0-stable',
		'2.3.0+4608-unknown-2994a6d0': '2.3.0-stable',
		'2.3.0+4608-master-2994a6d0': '2.3.0-stable',
		'2.3.0+1-master-2994a6d': '2.3.0-stable',

		'2.3.1+4641-v2-3.1-dc01ac7c': '2.3.1-stable',
		'2.3.1+4641-unknown-dc01ac7c': '2.3.1-stable',
		'2.3.1+4641-master-dc01ac7c': '2.3.1-stable',
		'2.3.1+1-unknown-dc01ac7': '2.3.1-stable',
		'2.3.1+1-master-dc01ac7c': '2.3.1-stable',
		'2.3.1+1-master-dc01ac7': '2.3.1-stable',

		'2.4.0+4877-v2-4.0-cd0b68c6': '2.4.0-stable',
		'2.4.0+4877-unknown-cd0b68c6': '2.4.0-stable',
		'2.4.0+4877-stable-2.4-cd0b68c6': '2.4.0-stable',
		'2.4.0+4877-master-cd0b68c6': '2.4.0-stable',
		'2.4.0+1-unknown-cd0b68c': '2.4.0-stable',

		'2.4.1+4898-v2-4.1-9646192a': '2.4.1-stable',
		'2.4.1+4898-unknown-9646192a': '2.4.1-stable',
		'2.4.1+4898-stable-2.4-9646192a': '2.4.1-stable',
		'2.4.1+4898-master-9646192a': '2.4.1-stable',
		'2.4.1+4898-heads-v2.4.1-9646192a': '2.4.1-stable',
		'2.4.1+4898-branch-v2.4.1-9646192a': '2.4.1-stable',
		'2.4.1+1-unknown-9646192': '2.4.1-stable',

		'2.4.2+4911-v2-4.2-fcb5a863': '2.4.2-stable',
		'2.4.2+4911-unknown-fcb5a863': '2.4.2-stable',
		'2.4.2+4911-master-fcb5a863': '2.4.2-stable',
		'2.4.2+4911-stable-2.4-fcb5a863': '2.4.2-stable',
		'2.4.2+4911-unknown-fcb5a8634': '2.4.2-stable',

		'3.0.0-rc1+5909-v3-0.0-rc1-725c3583': '3.0.0-rc1',
	}

	const sums: Record<string, number | undefined> = {}

	for (const { users, app_build } of stats) {
		let id = aliases[app_build]

		if (!id) {
			const match = app_build.match(stableRegex)
			if (
				match &&
				(match[1].startsWith('3.') ||
					match[1].startsWith('4.') ||
					match[1].startsWith('5.') ||
					match[1].startsWith('6.'))
			) {
				id = match[1]

				// If not a pre-release, append stable suffix
				if (id && id.indexOf('-') === -1) {
					id += '-stable'
				}
			}
		}

		if (!id) {
			const match = app_build.match(regex)
			if (match) {
				id = match[0]
			}
		}

		// const indexPlus = app_build.indexOf('+')
		// if (indexPlus != -1) {
		// 	id = app_build.slice(0, indexPlus)
		// }

		if (!id) id = 'other'

		if (id) {
			sums[id] = (sums[id] || 0) + Number(users)
		} else {
			console.log(users, app_build)
		}
	}

	return Object.entries<number | undefined>(sums).map(([version, user_count]) => ({
		type,
		version,
		user_count: user_count ?? 0,
	}))
}

/**
 * Satellite builds are reported as `3.9.0` for stable, and `3.9.0-817+a055972` (or similar) for others
 */
function translateSatelliteResults(stats: any[], type: StatsSamplePeriod): UserRow[] {
	const stableRegex = /^v?(\d+\.\d+\.\d+)$/
	const regex = /^v?(\d+\.\d+\.\d+)/

	const sums = new Map<string, number>()
	for (const { users, app_build } of stats) {
		let id = 'other'

		const stableMatch = stableRegex.exec(app_build ?? '')
		if (stableMatch) {
			id = `${stableMatch[1]}-stable`
		} else {
			const match = regex.exec(app_build ?? '')
			if (match) id = match[1]
		}

		sums.set(id, (sums.get(id) ?? 0) + Number(users))
	}

	return Array.from(sums, ([version, user_count]) => ({ type, version, user_count }))
}

interface UsersApp {
	/** Value of `app_name` in the User table */
	appName: string
	label: string
	/** Name used for collector output, such as dry-run files */
	name: string
	translate: (stats: any[], type: StatsSamplePeriod) => UserRow[]
	insert: (store: AppStore, data: UserRow[]) => Promise<{ count: number }>
}

const COMPANION: UsersApp = {
	appName: 'companion',
	label: 'Users',
	name: 'users',
	translate: translateCompanionResults,
	insert: async (store, data) => store.prismaDest.companionUsers.createMany({ data }),
}

const SATELLITE: UsersApp = {
	appName: 'satellite',
	label: 'Satellite Users',
	name: 'satellite-users',
	translate: translateSatelliteResults,
	insert: async (store, data) => store.prismaDest.satelliteUsers.createMany({ data }),
}

function formatQuery(app: UsersApp, interval: string) {
	return `SELECT COUNT(*) users, app_build FROM \`User\` WHERE app_name = '${app.appName}' AND updatedAt >= DATE_SUB(CURRENT_DATE, interval ${interval}) GROUP BY app_build;`
}

async function writeData(store: AppStore, app: UsersApp, stats: any[], type: StatsSamplePeriod) {
	const data = app.translate(stats, type)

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

async function runUsersFor(store: AppStore, app: UsersApp): Promise<void> {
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

export async function runUsers(store: AppStore): Promise<void> {
	await runUsersFor(store, COMPANION)
}

export async function runSatelliteUsers(store: AppStore): Promise<void> {
	await runUsersFor(store, SATELLITE)
}
