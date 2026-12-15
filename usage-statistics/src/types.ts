import type * as mariadb from 'mariadb'

import type { PrismaClient } from './prisma/client.js'

export interface AppStore {
	prismaDest: PrismaClient
	srcDb: mariadb.Connection
}
