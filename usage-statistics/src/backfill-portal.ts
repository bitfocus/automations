/**
 * Send the last 12 months of module usage to the developer portal, from the stats already collected.
 * This is safe to run multiple times. Surface modules were not collected before December 2026
 *
 * Usage: backfill-portal.js [--dry-run]
 */
import { PrismaMariaDb } from '@prisma/adapter-mariadb'

import { formatPortalDate, isPortalConfigured, postModuleUsage } from './portal.js'
import { PrismaClient, StatsSamplePeriod } from './prisma/client.js'
import { DRY_RUN, runWithRetry } from './util.js'
import type { PortalModuleType } from './portal.js'

const connectionString = process.env.DATABASE_URL
if (!connectionString) throw new Error('DATABASE_URL environment variable is required')
if (!DRY_RUN && !isPortalConfigured()) {
	throw new Error('PORTAL_URL and PORTAL_USAGE_SECRET environment variables are required')
}

const prisma = new PrismaClient({ adapter: new PrismaMariaDb(connectionString) })

try {
	const now = new Date()
	const year = now.getUTCFullYear()
	const month = now.getUTCMonth()
	const today = Date.UTC(year, month, now.getUTCDate())

	// The portal refuses anything older than 12 months. Start a day later, in case midnight passes while this runs
	const day = new Date(Date.UTC(year - 1, month, now.getUTCDate() + 1))

	const sentDays = { 'companion-connection': 0, 'companion-surface': 0 }
	for (; day.getTime() <= today; day.setUTCDate(day.getUTCDate() + 1)) {
		const date = formatPortalDate(day)
		const query = {
			where: {
				type: StatsSamplePeriod.day7,
				ts: { gte: new Date(day), lt: new Date(day.getTime() + 24 * 60 * 60 * 1000) },
			},
			orderBy: { id: 'asc' },
			select: { module: true, user_count: true },
		} as const

		const sendDay = async (moduleType: PortalModuleType, rows: { module: string; user_count: number }[]) => {
			// If the stats were collected multiple times that day, the last wins
			const users = new Map(rows.map((row) => [row.module, row.user_count]))
			const modules = Array.from(users, ([name, users]) => ({ name, users })).filter((m) => m.name && m.users > 0)
			if (modules.length === 0) return

			await postModuleUsage({ source: 'COMPANION', moduleType, date, modules })
			sentDays[moduleType]++
		}

		await runWithRetry(`Backfill connections ${date}`, async () =>
			sendDay('companion-connection', await prisma.companionModules.findMany(query))
		)
		await runWithRetry(`Backfill surfaces ${date}`, async () =>
			sendDay('companion-surface', await prisma.companionSurfaceModules.findMany(query))
		)
	}

	console.log(
		`Backfilled ${sentDays['companion-connection']} days of connections, ${sentDays['companion-surface']} days of surfaces`
	)
} finally {
	await prisma.$disconnect()
}
