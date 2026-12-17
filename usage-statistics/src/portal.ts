import { writeFile } from 'node:fs/promises'
import path from 'node:path'

import { DRY_RUN, runQuery } from './util.js'

export type PortalModuleType = 'companion-connection' | 'companion-surface'

/** Body of the `/api/system/module-usage` endpoint of the developer portal */
export interface PortalModuleUsage {
	source: 'COMPANION'
	moduleType: PortalModuleType
	/** YYYY-MM-DD */
	date: string
	/** Distinct users of each module over the 7 days leading up to the date. Modules without any can be left out */
	modules: { name: string; users: number }[]
}

export function isPortalConfigured(): boolean {
	return !!process.env.PORTAL_URL && !!process.env.PORTAL_USAGE_SECRET
}

/** Whether usage should be sent to the portal, or to a file in a dry run */
export function isPortalEnabled(): boolean {
	if (DRY_RUN || isPortalConfigured()) return true

	console.warn('Not sending usage to the portal, PORTAL_URL and PORTAL_USAGE_SECRET are not set')
	return false
}

export function formatPortalDate(date: Date): string {
	return date.toISOString().slice(0, 10)
}

/**
 * Send the usage of every module of a type for a day to the developer portal.
 * The portal replaces anything it already has for that day, so this is safe to repeat
 */
export async function postModuleUsage(usage: PortalModuleUsage): Promise<void> {
	const id = `${usage.moduleType} ${usage.date}`

	if (DRY_RUN) {
		await writeFile(
			path.join(import.meta.dirname, `../dry-run/portal-${usage.moduleType}-${usage.date}.json`),
			JSON.stringify(usage, null, 2)
		)
		return
	}

	const { PORTAL_URL, PORTAL_USAGE_SECRET } = process.env
	if (!PORTAL_URL || !PORTAL_USAGE_SECRET) throw new Error('PORTAL_URL and PORTAL_USAGE_SECRET are required')

	const response = await fetch(new URL('/api/system/module-usage', PORTAL_URL), {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${PORTAL_USAGE_SECRET}`,
			'Content-Type': 'application/json',
		},
		body: JSON.stringify(usage),
		signal: AbortSignal.timeout(60 * 1000),
	})
	if (!response.ok) {
		throw new Error(`Portal refused ${id}: ${response.status} ${(await response.text()).slice(0, 1000)}`)
	}

	const result = (await response.json()) as { stored: number; unknownModules: string[] }
	console.log(`Sent ${id} to portal: ${result.stored} stored, ${result.unknownModules.length} unknown modules`)
}

/**
 * Send the result of a 7 day usage query to the developer portal, if it is enabled.
 * This handles its own retries and never throws, as the queries are too slow to be repeated because of the portal
 */
export async function sendQueriedUsage(
	moduleType: PortalModuleType,
	rows: { module: string; users: number | bigint; date: string }[]
): Promise<void> {
	if (!isPortalEnabled()) return

	const modules = rows.filter((row) => !!row.module).map((row) => ({ name: row.module, users: Number(row.users) }))
	if (modules.length === 0) {
		console.warn(`No usage of any ${moduleType} modules, not sending to portal`)
		return
	}

	await runQuery(`Send ${moduleType} to portal`, async () =>
		postModuleUsage({ source: 'COMPANION', moduleType, date: rows[0].date, modules })
	)
}
