type LogMeta = Record<string, unknown>;

const formatMeta = (meta?: LogMeta): unknown[] => (meta && Object.keys(meta).length > 0 ? [meta] : []);

export const logger = {
  debug(name: string, meta?: LogMeta): void {
    console.debug(name, ...formatMeta(meta));
  },
  info(name: string, meta?: LogMeta): void {
    console.info(name, ...formatMeta(meta));
  },
  warn(name: string, meta?: LogMeta): void {
    console.warn(name, ...formatMeta(meta));
  },
  error(name: string, meta?: LogMeta): void {
    console.error(name, ...formatMeta(meta));
  },
};
