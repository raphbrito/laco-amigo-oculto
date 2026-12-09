'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';

type Mode = 'off' | 'all' | 'selected';
type Person = { id: string; name: string };
type PrivateEntry = { giver: string; external: string | null; carry_purchase: boolean; purchased: boolean; conflict: boolean; retained: boolean | null; eligible: string[] | null };
type Admin = { active: number; authorized: number; allowed: string[]; external: number; purchased: number; pending: number; ready: boolean };
type Status = { mode: Mode; version: number; drawn: boolean; admin: Admin | null; own: PrivateEntry[];
  results: { giver: string; recipient_name: string }[] };

async function rpc<T>(name: string, params: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase().rpc(name, params);
  if (error) throw new Error(error.message);
  return data as T;
}

export function ProtectedDraw({ group, people, onUpdate, onWishes, settings = false }: {
  group: string; people: Person[]; onUpdate: () => Promise<void>; onWishes: () => void; settings?: boolean;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<'keep' | 'replace'>('keep');
  const latest = useRef(0);
  const load = useCallback(() => rpc<Status>('draw_preservation_status', { p_group: group }), [group]);

  useEffect(() => {
    let active = true;
    const update = async () => {
      const request = ++latest.current;
      try {
        const next = await load();
        if (active && request === latest.current) setStatus(current => current && current.version > next.version ? current : next);
      } catch (e) {
        if (active && request === latest.current) { setStatus(null); setError((e as Error).message); }
      }
    };
    void update();
    const timer = window.setInterval(update, 12000);
    window.addEventListener('focus', update);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('focus', update); };
  }, [load]);

  async function change(name: string, params: Record<string, unknown>, success: string) {
    latest.current++;
    setBusy(true); setError(''); setNotice('');
    try {
      await rpc(name, { p_group: group, ...params });
      const request = ++latest.current;
      const next = await load();
      if (request === latest.current) setStatus(next);
      setNotice(success);
      await onUpdate();
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  }

  const name = (id: string) => people.find(p => p.id === id)?.name ?? 'Perfil vinculado';
  const admin = status?.admin;
  const messages = <>{error && <p role="alert" className="notice">{error}</p>}{notice && <p role="status" className="notice">{notice}</p>}</>;
  if (!status) return error ? messages : <p role="status">Carregando informações do sorteio…</p>;

  if (settings) return admin && <>
    <hr /><h3>Preservar resultados de um sorteio anterior</h3>
    <p>Permita que participantes mantenham privadamente os resultados de outra plataforma.</p>
    <form key={status.mode + admin.allowed.join(',')} onSubmit={e => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      void change('configure_preservation', { p_mode: form.get('mode'), p_allowed: form.getAll('allowed') }, 'Permissões salvas.');
    }}>
      <label>Quem pode informar um resultado anterior<select name="mode" defaultValue={status.mode}>
        <option value="off">Desativado</option><option value="all">Todos os participantes</option>
        <option value="selected">Participantes selecionados</option>
      </select></label>
      <details open={status.mode === 'selected'}><summary>Selecionar participantes para o modo individual</summary>
        {people.map(person => <label className="check" key={person.id}>
          <input type="checkbox" name="allowed" value={person.id} defaultChecked={admin.allowed.includes(person.id)} />{person.name}
        </label>)}
      </details>
      <button disabled={busy}>Salvar preservação</button>
    </form>{messages}
  </>;

  async function draw() {
    if (!status || !admin) return;
    const keep = choice === 'keep';
    if (!window.confirm('Realizar o sorteio? O resultado vigente será substituído após a validação.')) return;
    const replace = !keep && admin.purchased > 0;
    if (replace && !window.confirm('Há presentes já comprados. Confirma substituir também esses resultados?')) return;
    await change('draw_group_protected', { p_keep_purchased: keep, p_confirm_replace: replace, p_version: status.version }, 'Sorteio concluído. Os resultados atuais estão disponíveis.');
    setChoice('keep');
  }

  return <>
    {messages}
    {admin && <>
      <p>{admin.active} participantes · {admin.authorized} autorizados · {admin.external} resultados externos registrados · {admin.purchased} presentes marcados.</p>
      {status.mode === 'selected' && <p>{admin.pending} confirmações pendentes.</p>}
      <p>{admin.ready ? 'As regras gerais permitem um sorteio. Os vínculos privados serão validados ao realizar o sorteio.' : 'Confira o número de participantes e as restrições gerais.'}</p>
      {(status.drawn || admin.purchased > 0) && <fieldset className="draw-mode" disabled={busy}>
        <legend>Modalidade do novo sorteio</legend>
        <label className="check"><input type="radio" name="draw-mode" checked={choice === 'keep'} onChange={() => setChoice('keep')} />Preservar presentes já comprados</label>
        <label className="check"><input type="radio" name="draw-mode" checked={choice === 'replace'} onChange={() => setChoice('replace')} />Refazer sorteio integralmente</label>
      </fieldset>}
      <button disabled={busy || !admin.ready} onClick={draw}>{status.drawn || admin.purchased ? 'Refazer sorteio' : 'Realizar sorteio'}</button>
      <p className="fine">De 3 a 40 participantes.</p>
    </>}
    {[...status.own].sort((a,b) => name(a.giver).localeCompare(name(b.giver), 'pt-BR', {sensitivity:'base',numeric:true})).map(entry => {
      const result = status.results.find(r => r.giver === entry.giver);
      return <div className="result" key={entry.giver}>
        <strong>{name(entry.giver)}</strong>
        {entry.conflict && <p role="alert">Há uma pendência privada no seu resultado protegido. Revise ou cancele a preservação antes do próximo sorteio.</p>}
        {entry.retained && <p>Seu resultado foi mantido no sorteio atual.</p>}
        {result && <><p>🎁 Você tirou <strong>{result.recipient_name}</strong>.</p><button onClick={onWishes}>Ver desejos</button></>}
        {!status.drawn && entry.eligible && <form key={entry.external ?? 'empty'} onSubmit={e => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          const recipient = form.get('recipient');
          if (recipient && window.confirm('Confirmar este resultado anterior em sigilo?')) void change('set_external_pair', { p_giver: entry.giver, p_recipient: recipient, p_carry_purchase: form.has('purchased') }, 'Resultado anterior registrado em sigilo.');
        }}>
          <p>Selecione quem você tirou anteriormente. Essa informação ficará em sigilo, inclusive para o organizador.</p>
          <label>Manter meu amigo oculto anterior<select name="recipient" required defaultValue={entry.external ?? ''}>
            <option value="">Selecione uma pessoa</option>
            {entry.external && !entry.eligible.includes(entry.external) && <option value={entry.external} disabled>Resultado anterior indisponível</option>}
            {people.filter(person => entry.eligible?.includes(person.id)).map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select></label>
          <label className="check"><input type="checkbox" name="purchased" defaultChecked={entry.carry_purchase} />Já comprei o presente deste resultado anterior</label>
          <p className="fine">Marque para que o resultado também fique protegido quando o sorteio for refeito no Laço.</p>
          <button disabled={busy}>Confirmar resultado anterior</button>
        </form>}
        {!status.drawn && entry.external && <button className="mutedButton" disabled={busy} onClick={() => change('set_external_pair', { p_giver: entry.giver, p_recipient: null }, 'Solicitação cancelada.')}>Cancelar preservação anterior</button>}
        {(result || entry.purchased) && <><label className="check"><input type="checkbox" checked={entry.purchased} disabled={busy} onChange={e => change('set_gift_purchased', { p_giver: entry.giver, p_purchased: e.target.checked, p_version: status.version }, 'Marcação atualizada em sigilo.')} />Já comprei meu presente</label>
          <p className="fine">Marque para que este resultado possa ser mantido se o sorteio for refeito.</p></>}
      </div>;
    })}
    {!status.drawn && <p>Aguardando sorteio.</p>}
  </>;
}

type Removed = { group_id: string; title: string; giver: string; person_name: string; source: string; version: number };
export function RemovedProtections() {
  const [entries, setEntries] = useState<Removed[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    const load = () => rpc<Removed[]>('my_removed_protections', {}).then(rows => { if (active) setEntries(rows); }, () => {});
    void load(); window.addEventListener('focus', load);
    return () => { active = false; window.removeEventListener('focus', load); };
  }, []);
  if (!entries.length && !error) return null;
  return <section className="panel"><h2>Pendências privadas de sorteios</h2>{error && <p role="alert">{error}</p>}
    {entries.map(entry => <div key={entry.group_id + entry.giver}>
      <p>{entry.person_name} saiu de {entry.title} e ainda tem um resultado protegido.</p>
      <button disabled={busy} onClick={async () => {
        if (!window.confirm('Cancelar a preservação deste resultado?')) return;
        setBusy(true); setError('');
        try {
          if (entry.source === 'external') await rpc('set_external_pair', { p_group: entry.group_id, p_giver: entry.giver, p_recipient: null });
          else await rpc('set_gift_purchased', { p_group: entry.group_id, p_giver: entry.giver, p_purchased: false, p_version: entry.version });
          setEntries(await rpc<Removed[]>('my_removed_protections', {}));
        } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
      }}>Cancelar preservação</button>
    </div>)}
  </section>;
}
