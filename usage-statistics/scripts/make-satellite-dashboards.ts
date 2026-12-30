/**
 * Generate the Satellite Grafana dashboards from the Companion ones.
 *
 * Export the Companion dashboards from Grafana (v2 json) into the grafana folder, then run `yarn grafana:satellite`.
 * The Companion exports are found by their title, so the timestamped export filenames don't matter.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const GRAFANA_DIR = path.join(import.meta.dirname, '../grafana')

interface PanelQuery {
	kind: 'PanelQuery'
	spec: {
		refId: string
		hidden: boolean
		query: { spec: { rawSql?: string; table?: string } & Record<string, unknown> }
	}
}

interface DashboardElement {
	spec: {
		title: string
		data: { spec: { queries: PanelQuery[] } }
		vizConfig: { group: string; spec: { fieldConfig: { overrides: unknown[] } } }
	}
}

interface Dashboard {
	apiVersion: string
	kind: 'Dashboard'
	metadata: { name: string; namespace?: string } & Record<string, unknown>
	spec: { title: string; elements: Record<string, DashboardElement> } & Record<string, unknown>
}

async function findDashboard(title: string): Promise<Dashboard> {
	for (const file of await readdir(GRAFANA_DIR)) {
		if (!file.endsWith('.json')) continue
		const dashboard = JSON.parse(await readFile(path.join(GRAFANA_DIR, file), 'utf8'))
		if (dashboard?.kind === 'Dashboard' && dashboard.spec?.title === title) return dashboard
	}
	throw new Error(`No exported dashboard titled "${title}" found in ${GRAFANA_DIR}`)
}

async function writeDashboard(dashboard: Dashboard, name: string, title: string): Promise<void> {
	dashboard.spec.title = title
	// Replace the metadata, so that importing creates a new dashboard rather than overwriting the companion one
	dashboard.metadata = { name, namespace: dashboard.metadata.namespace ?? 'default' }

	const json = JSON.stringify(dashboard, null, 2)
	if (json.includes('companion_')) throw new Error(`${name} still references a companion table`)

	await writeFile(path.join(GRAFANA_DIR, `${name}.json`), json + '\n')
	console.log(`Wrote ${name}.json`)
}

/** Platforms: the same panels, pointed at the satellite tables */
async function makePlatforms(): Promise<void> {
	const source = await findDashboard('Companion - User Platform')
	const json = JSON.stringify(source)
		.replaceAll('companion_platform_stats', 'satellite_platform_stats')
		.replaceAll('companion_platforms', 'satellite_platforms')
		// Leftover query builder state, unused as the queries are raw sql
		.replaceAll('companion_users', 'satellite_users')

	await writeDashboard(JSON.parse(json), 'satellite-user-platform', 'Satellite - User Platform')
}

function versionsSql(label: string, where: string, grouped = true): string {
	return [
		'SELECT',
		'$__time(ts),',
		`${label} as valueOne,`,
		`${grouped ? 'SUM(user_count)' : 'user_count'} as metric`,
		'FROM satellite_users',
		`WHERE $__timeFilter(ts) AND type = "$sampleperiod" AND ${where}`,
		...(grouped ? ['GROUP BY ts, valueOne'] : []),
		'ORDER BY ts ASC',
	].join('\n')
}

/**
 * Versions: the companion queries are built around companion's version history, so these are rebuilt.
 * Satellite versions are 'X.Y.Z-stable' for releases, 'X.Y.Z' for beta builds and 'other' when unparsable
 */
async function makeVersions(): Promise<void> {
	const dashboard = await findDashboard('Companion - Versions')

	// 1.x and 2.x are long dead
	const OLD = "(version = 'other' OR version LIKE '1.%' OR version LIKE '2.%')"
	const CURRENT = "version != 'other' AND version NOT LIKE '1.%' AND version NOT LIKE '2.%'"

	const other: [string, string] = ['other', versionsSql('"other"', OLD)]
	const stable: [string, string] = ['stable', versionsSql('version', `${CURRENT} AND version LIKE '%-stable'`, false)]
	const stableMinor: [string, string] = [
		'stable minor',
		versionsSql("LEFT(version, LOCATE('.', version, 3) - 1)", `${CURRENT} AND version LIKE '%-stable'`),
	]
	const beta: [string, string] = [
		'beta',
		versionsSql(
			"CONCAT(LEFT(version, LOCATE('.', version) - 1), '.x beta')",
			`${CURRENT} AND version NOT LIKE '%-stable'`
		),
	]
	const sum: [string, string] = ['sum', versionsSql('"sum"', '1 = 1')]
	const raw: [string, string] = ['raw', versionsSql('version', '1 = 1', false)]

	// Keyed by panel title, as that is stable between exports
	const panels: Record<string, [refId: string, sql: string][]> = {
		'Versions - Raw': [raw],
		'Versions - Simplified': [other, stable, beta, sum],
		'Versions - Simplified (Stacked)': [other, stable, beta],
	}

	for (const [key, element] of Object.entries<DashboardElement>(dashboard.spec.elements)) {
		const title = element.spec.title
		let queries = panels[title]
		if (!queries && title === 'Versions - Simplified (Stacked %)') {
			// There are two panels with this title, the pie chart groups by minor version
			queries = element.spec.vizConfig.group === 'piechart' ? [other, stableMinor, beta] : [other, stable, beta]
		}
		if (!queries) throw new Error(`Unknown panel "${title}" (${key}) in Companion - Versions`)

		const template = element.spec.data.spec.queries[0]
		element.spec.data.spec.queries = queries.map(([refId, rawSql]) => {
			const query: PanelQuery = structuredClone(template)
			query.spec.refId = refId
			query.spec.hidden = false
			query.spec.query.spec.rawSql = rawSql
			delete query.spec.query.spec.table
			return query
		})
		// Any overrides would refer to companion series names
		element.spec.vizConfig.spec.fieldConfig.overrides = []
	}

	await writeDashboard(dashboard, 'satellite-versions', 'Satellite - Versions')
}

await makePlatforms()
await makeVersions()
