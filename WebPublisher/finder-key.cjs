// Shared Finder key: an API ID and hash registered by the site owner, so that
// people can search listings after signing in with only a phone number or a
// QR code. It comes from build variables (Cloudflare Workers Builds) and never
// from repository files: Telegram blocks API IDs that are published openly.
// The key is used for reading only; Publisher always asks for a personal key.
function finderKey(env = process.env) {
  const id = String(env.TGMA_FINDER_API_ID ?? "").trim();
  const hash = String(env.TGMA_FINDER_API_HASH ?? "").trim().toLowerCase();
  if (!id && !hash) return null;
  const apiId = Number(id);
  if (!/^\d{1,10}$/.test(id) || !Number.isInteger(apiId) || apiId < 1 || apiId > 2147483647 || !/^[a-f\d]{32}$/.test(hash))
    throw new Error("TGMA_FINDER_API_ID and TGMA_FINDER_API_HASH must hold a Telegram API ID and a 32-character hash");
  return { apiId, apiHash: hash };
}
module.exports = { finderKey };
