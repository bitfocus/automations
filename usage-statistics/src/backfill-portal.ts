/**
 * Send the last 12 months of connection usage to the developer portal, from the stats already collected.
 * This is safe to run multiple times. Surfaces are not included, as their usage has not been collected before
 *
 * Usage: backfill-portal.js [--dry-run]
 */
import { PrismaMariaDb } from '@prisma/adapter-mariadb'

import { formatPortalDate, isPortalConfigured, postModuleUsage } from './portal.js'
import { PrismaClient, StatsSamplePeriod } from './prisma/client.js'
import { DRY_RUN, runWithRetry } from './util.js'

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

	let sentDays = 0
	const missingDays: string[] = []
	for (; day.getTime() <= today; day.setUTCDate(day.getUTCDate() + 1)) {
		const date = formatPortalDate(day)
		const nextDay = new Date(day.getTime() + 24 * 60 * 60 * 1000)

		await runWithRetry(`Backfill ${date}`, async () => {
			const rows = await prisma.companionModules.findMany({
				where: { type: StatsSamplePeriod.day7, ts: { gte: new Date(day), lt: nextDay } },
				orderBy: { id: 'asc' },
				select: { module: true, user_count: true },
			})

			// If the stats were collected multiple times that day, the last wins
			const users = new Map(rows.map((row) => [row.module, row.user_count]))
			const modules = Array.from(users, ([name, users]) => ({ name, users })).filter((m) => m.name && m.users > 0)
			if (modules.length === 0) {
				missingDays.push(date)
				return
			}

			await postModuleUsage({ source: 'COMPANION', moduleType: 'companion-connection', date, modules })
			sentDays++
		})
	}

	console.log(`Backfilled ${sentDays} days. ${missingDays.length} had no stats: ${missingDays.join(', ') || '-'}`)
} finally {
	await prisma.$disconnect()
}
