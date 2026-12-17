export const DRY_RUN =
	process.env.DRY_RUN === '1' || process.env.DRY_RUN === 'true' || process.argv.slice(2).includes('--dry-run')

export async function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms || 0))
}

export async function runWithRetry(identifier: string, fcn: () => Promise<void>): Promise<void> {
	try {
		await fcn()
	} catch (_e) {
		console.warn(`Query ${identifier} failed. Retrying...`, _e)

		// Sleep in case something is down briefly
		await sleep(30 * 1000)

		// Try and hope it is better
		await fcn()
	}
}

let sourceQueue: Promise<unknown> = Promise.resolve()

/**
 * Wait for everything else using the source db to finish before running this.
 * The single connection only handles one query at a time anyway. Must not be nested, as it would wait for itself
 */
export async function runExclusive<T>(fn: () => Promise<T>): Promise<T> {
	const result = sourceQueue.then(fn)
	sourceQueue = result.catch(() => undefined)
	return result
}

async function runTimed(identifier: string, fn: () => Promise<void>): Promise<void> {
	const start = performance.now()
	try {
		await fn()
	} finally {
		console.log(`${identifier} took ${performance.now() - start}ms`)
	}
}

/** Run something with a retry, logging how long it took and any failure. This never throws */
export async function runTask(identifier: string, runFn: () => Promise<void>): Promise<void> {
	await runWithRetry(identifier, async () => runTimed(identifier, runFn)).catch((e) => {
		console.error(`${identifier} failed`, e)
	})
}

/** The same as `runTask`, for anything which queries the source db. Time spent waiting for other queries isn't logged */
export async function runQuery(identifier: string, runFn: () => Promise<void>): Promise<void> {
	await runWithRetry(identifier, async () => runExclusive(async () => runTimed(identifier, runFn))).catch((e) => {
		console.error(`${identifier} failed`, e)
	})
}
