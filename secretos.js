// Reemplaza secretos reconocibles por [SECRETO:tipo] antes de guardar un texto.
// Funciona por patrones: una contraseña suelta en una frase ("la clave es Perro2024") no se detecta.

// Valores que parecen referencias y no secretos (process.env.X, ${X}, $X, <X>, %X%, os.environ…) o que ya se filtraron.
const REFERENCIA = /^(process\.env|import\.meta\.env|os\.environ|env\.|\$|\{|<|%|\[SECRETO|\*+$|x+$)/i;

const PATRONES = [
  ['clave privada', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g],
  ['github', /\b(?:gh[posur]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/g],
  ['anthropic', /\bsk-ant-[A-Za-z0-9_-]{20,}/g],
  ['openai', /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/g],
  ['aws', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['slack', /\bxox[abposr]-[A-Za-z0-9-]{10,}/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g],
  ['bearer', /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{20,}/gi, 1],
  // Credenciales en URLs: https://usuario:clave@host
  ['url', /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]{3,}(?=@)/gi, 1],
  // Connection strings de Azure y pares clave=valor (también dentro de connection strings de SQL Server o Postgres).
  ['clave', /\b((?:AccountKey|SharedAccessKey|password|passwd|pwd|secret|client[_-]?secret|api[_-]?key|access[_-]?token|auth[_-]?token|token)\s*[=:]\s*["']?)([^\s"';,]{6,})/gi, 1, 2],
];

export function filtrarSecretos(texto) {
  if (!texto) return texto;
  let t = String(texto);
  for (const [tipo, re, prefijo, valor] of PATRONES) {
    t = t.replace(re, (...m) => {
      if (valor && REFERENCIA.test(m[valor])) return m[0];
      return (prefijo ? m[prefijo] : '') + `[SECRETO:${tipo}]`;
    });
  }
  return t;
}
