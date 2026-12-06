'use client';

import { useEffect, useState } from 'react';
import type { AuthError, User } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

export function accessError(error: AuthError): string {
  switch (error.code) {
    case 'weak_password': return 'A senha não atende às regras de segurança. Use uma senha mais forte.';
    case 'same_password': return 'Escolha uma senha diferente da senha atual.';
    case 'reauthentication_needed': return 'Confirme o acesso com o código enviado ao seu e-mail.';
    case 'reauthentication_not_valid': return 'Código inválido ou expirado. Solicite outro código.';
    case 'email_not_confirmed': return 'Confirme seu e-mail primeiro.';
    case 'email_exists': case 'identity_already_exists': return 'O Supabase detectou um conflito de credenciais. Entre pelo método que já funciona para esta conta.';
    case 'over_email_send_rate_limit': case 'over_request_rate_limit': return 'Aguarde alguns instantes antes de solicitar outro e-mail.';
    case 'session_not_found': case 'session_expired': case 'refresh_token_not_found': return 'Sua sessão expirou. Entre novamente.';
    case 'invalid_credentials': return 'Confira suas credenciais e tente novamente.';
    default: return 'Não foi possível concluir a operação. Tente novamente ou entre pelo método que você já usa.';
  }
}

export function AccessSecurity({ user, recovery, onDone, onClose }: { user: User; recovery: boolean; onDone: () => void; onClose: () => void }) {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [show, setShow] = useState(false);
  const [nonceRequired, setNonceRequired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const google = user.identities?.some(identity => identity.provider === 'google') ?? user.app_metadata.providers?.includes('google');
  useEffect(() => {
    let active = true;
    supabase().rpc('has_access_password').then(({ data,error }) => {
      if (!active) return;
      if (error) setFeedback('Não foi possível verificar se já existe uma senha.');
      else setConfigured(Boolean(data));
    });
    return () => { active = false; };
  }, [user.id]);

  async function sendCode() {
    setBusy(true); setFeedback('');
    try {
      const { error } = await supabase().auth.reauthenticate();
      setFeedback(error ? accessError(error) : 'Código solicitado. Confira seu e-mail.');
    } finally { setBusy(false); }
  }

  return <section className="panel" aria-labelledby="access-title"><h2 id="access-title">Segurança e acesso</h2>
    <p>Conta Google: {google ? 'vinculada' : 'não vinculada'}.</p>
    <p>E-mail e senha: {configured === null ? 'verificando' : configured ? 'configurado' : 'não configurado'}.</p>
    <p>{recovery ? 'Escolha uma nova senha para recuperar o acesso.' : 'A senha permite entrar com o e-mail desta conta. Você pode continuar usando o Google se ele estiver vinculado.'}</p>
    <form onSubmit={async e => {
      e.preventDefault();
      const form = e.currentTarget;
      const values = new FormData(form);
      const password = String(values.get('password') ?? '');
      if (password !== values.get('confirm')) { setFeedback('A confirmação precisa ser igual à nova senha.'); return; }
      if (password.length < 8) { setFeedback('Use pelo menos 8 caracteres.'); return; }
      setBusy(true); setFeedback('');
      try {
        const auth = supabase().auth;
        const { data, error: sessionError } = await auth.getUser();
        if (sessionError || data.user?.id !== user.id || !data.user.email_confirmed_at) {
          setFeedback('Entre novamente com uma conta de e-mail confirmado.'); return;
        }
        const nonce = String(values.get('nonce') ?? '').trim();
        const current = String(values.get('current') ?? '');
        const { error } = await auth.updateUser({ password, ...(nonce ? { nonce } : {}), ...(current ? { current_password: current } : {}) });
        if (error) {
          if (error.code === 'reauthentication_needed') {
            setNonceRequired(true);
            setFeedback('Por segurança, solicite um código e informe-o para continuar.');
          } else setFeedback(accessError(error));
          return;
        }
        form.reset(); setNonceRequired(false); setConfigured(true); setFeedback('Senha atualizada.'); onDone();
      } catch { setFeedback('Não foi possível atualizar a senha. Confira sua conexão.'); }
      finally { setBusy(false); }
    }}>
      <label>E-mail da conta<input value={user.email ?? ''} readOnly type="email" /></label>
      {configured && !recovery && <label>Senha atual, se exigida pelo provedor<input name="current" type={show ? 'text' : 'password'} autoComplete="current-password" /></label>}
      <label>Nova senha<input name="password" type={show ? 'text' : 'password'} minLength={8} autoComplete="new-password" required aria-describedby="access-password-help" /></label>
      <label>Confirme a nova senha<input name="confirm" type={show ? 'text' : 'password'} minLength={8} autoComplete="new-password" required /></label>
      <label className="check"><input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} />Mostrar senhas</label>
      <p id="access-password-help" className="fine">Use pelo menos 8 caracteres. Prefira uma senha longa e exclusiva.</p>
      {nonceRequired && <><button type="button" className="mutedButton" disabled={busy} onClick={sendCode}>Enviar código por e-mail</button>
        <label>Código de segurança<input name="nonce" inputMode="numeric" autoComplete="one-time-code" required /></label></>}
      <button disabled={busy || (configured === null && !recovery)}>{configured ? 'Alterar senha' : 'Definir senha'}</button>
      <button type="button" className="mutedButton" disabled={busy} onClick={onClose}>Fechar</button>
    </form>
    {feedback && <p role="status" className="notice">{feedback}</p>}
  </section>;
}
