import Fastify from 'fastify';
import { z } from 'zod';
import { makePool, makeReadPool } from '../../server/db/index.js';
import { backfillReadModels, processOutboxOnce } from '../../server/shared/events/consumer.js';

const port = Number(process.env.CATALOG_READ_PORT || 3101);
const host = process.env.HOST || '127.0.0.1';
const writePool = makePool();
const readPool = makeReadPool();

await writePool.query('SELECT 1 FROM CatalogReadModel LIMIT 1');
await backfillReadModels(writePool);

const app = Fastify({ logger: { level: process.env.LOG_LEVEL || 'info' } });

const QuerySchema = z.object({
  q: z.string().optional(),
  category: z.string().optional()
});

app.get('/health', async () => ({ ok: true, service: 'catalog-read' }));

app.get('/catalog', async (request, reply) => {
  const parsed = QuerySchema.safeParse(request.query);
  if (!parsed.success) return reply.code(400).send({ message: 'Tham số không hợp lệ.' });
  const [rows] = await readPool.execute(
    'SELECT maSach,tenSach,tenTG,tenTL,soLuongCon,soLuongTong,banSanSang AS soLuongKhaDung FROM CatalogReadModel ORDER BY tenSach,maSach LIMIT 200'
  );
  return rows;
});

app.get('/catalog/:code', async (request, reply) => {
  const code = String(request.params.code || '');
  const [[row]] = await readPool.execute(
    'SELECT maSach,tenSach,tenTG,tenTL,soLuongCon,soLuongTong,banSanSang AS soLuongKhaDung FROM CatalogReadModel WHERE maSach=?',
    [code]
  );
  if (!row) return reply.code(404).send({ message: 'Không tìm thấy sách.' });
  return row;
});

const timer = setInterval(() => {
  processOutboxOnce(writePool, {}).catch(error => app.log.error({ err: error }, 'Catalog read sync error'));
}, 5000);
timer.unref();

const close = async () => {
  clearInterval(timer);
  await readPool.end();
  await writePool.end();
  await app.close();
};
process.on('SIGTERM', close);
process.on('SIGINT', close);

try {
  await app.listen({ port, host });
  app.log.info(`Catalog read service: http://${host}:${port}`);
} catch (error) {
  app.log.error(error);
  process.exit(1);
}