// D1 simulado con node:sqlite, para las pruebas.
export function d1Falso(base) {
  const lee = sql => /^\s*(SELECT|WITH)\b|\bRETURNING\b/i.test(sql);
  const ejecutar = (sql, args) => {
    const st = base.prepare(sql);
    return lee(sql) ? { results: st.all(...args), meta: { changes: 0 } } : { results: [], meta: { changes: Number(st.run(...args).changes) } };
  };
  const sentencia = (sql, args = []) => ({ sql, args, bind: (...a) => sentencia(sql, a), all: async () => ejecutar(sql, args) });
  return {
    prepare: sql => sentencia(sql),
    async batch(sts) {
      base.exec('BEGIN');
      try { const rs = sts.map(x => ejecutar(x.sql, x.args)); base.exec('COMMIT'); return rs; }
      catch (e) { base.exec('ROLLBACK'); throw e; }
    },
  };
}
