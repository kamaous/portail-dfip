/* Cases à cocher des permissions, par module (profils et rôles).
   origine : si fourni, signale les permissions ajoutées / retirées par rapport à l'origine. */
export default function GrillePermissions({ modules, perms, setPerms, origine, lecture }) {
  function basculer(code, voir) {
    setPerms(p => {
      const n = new Set(p);
      if (n.has(code)) {
        n.delete(code);
        if (code === voir) [...n].filter(c => c.split('.')[0] === code.split('.')[0]).forEach(c => n.delete(c)); // sans voir, pas d'action
      } else { n.add(code); if (voir) n.add(voir); }
      return n;
    });
  }
  function basculerModule(m) {
    setPerms(p => {
      const n = new Set(p);
      const tout = m.permissions.every(x => n.has(x.code));
      m.permissions.forEach(x => (tout ? n.delete(x.code) : n.add(x.code)));
      return n;
    });
  }
  return (
    <div className="grid sm:grid-cols-2 gap-3">
      {modules.map(m => (
        <fieldset key={m.module} disabled={lecture} className="border border-slate-200 rounded-xl p-3 min-w-0">
          <legend className="px-1 text-xs font-semibold text-slate-700">
            {m.label}
            {!lecture && (
              <button type="button" onClick={() => basculerModule(m)} className="ml-2 font-medium text-blue-700 hover:underline">
                {m.permissions.every(x => perms.has(x.code)) ? 'tout retirer' : 'tout cocher'}
              </button>
            )}
          </legend>
          <div className="space-y-1.5">
            {m.permissions.map(x => {
              const voir = m.permissions.find(y => y.code === `${x.code.split('.')[0]}.voir`)?.code || null;
              const coche = perms.has(x.code);
              const change = origine && coche !== origine.has(x.code);
              return (
                <label key={x.code} className={`flex items-start gap-2 text-sm text-slate-700 ${lecture ? '' : 'cursor-pointer'}`}>
                  <input type="checkbox" checked={coche} onChange={() => basculer(x.code, voir)} className="mt-0.5 !w-auto accent-[#1e3a5f]" />
                  <span>{x.label}
                    {change && <span className={`badge ml-1.5 text-[10px] ${coche ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>{coche ? 'ajoutée' : 'retirée'}</span>}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
}
