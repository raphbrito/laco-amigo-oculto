'use client';
import {useCallback,useEffect,useRef,useState,FormEvent} from 'react';
import {supabase} from '@/lib/supabase';
import type {User} from '@supabase/supabase-js';
import { ProtectedDraw, RemovedProtections } from './draw-protection';
import { AccessSecurity, accessError } from './access-security';

type Person={id:string;owner_id:string;name:string;is_dependent:boolean};
type Group={id:string;title:string;description:string;event_date:string|null;location:string;min_value:number|null;max_value:number|null;blocked_families:boolean;drawn_at:string|null};
type Member={group_id:string;person_id:string;role:string;family_id:string|null;people:Person|null};
type Family={id:string;group_id:string;name:string;block_draw:boolean};
type InviteInfo={id:string;created_at:string;used_count:number;expires_at:string|null;max_uses:number|null;revoked_at:string|null};
type Wish={id:string;group_id:string;person_id:string;title:string;details:string;link:string};
type Post={id:string;group_id:string;person_id:string;body:string;created_at:string};
type Event={id:string;event:string;reason:string;created_at:string};
const err=(e:unknown):string=>{
 const message=e instanceof Error?e.message:e&&typeof e==='object'&&'message' in e?String(e.message):'';
 if(/failed to fetch|networkerror|load failed|network request failed/i.test(message))return 'Não foi possível conectar ao Laço. Confira sua conexão e tente novamente.';
 if(e instanceof Error)return e.message;
 if(e&&typeof e==='object'){
  const x=e as {message?:string;details?:string;hint?:string;code?:string};
  return [x.message,x.details,x.hint,x.code?`Código: ${x.code}`:null].filter(Boolean).join(' | ')||JSON.stringify(e);
 }
 return String(e);
};
const short=(d:string|null)=>d?new Date(d).toLocaleDateString('pt-BR'):'A definir';
const participantNames=new Intl.Collator('pt-BR',{sensitivity:'base',numeric:true});

const drawReturnKey='laco_pending_draw_return';

export default function Laco({directDraw=false}:{directDraw?:boolean}){
 const [config,setConfig]=useState(true),[user,setUser]=useState<User|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[authMode,setAuthMode]=useState<'login'|'signup'>('login');
 const [name,setName]=useState(''),[email,setEmail]=useState(''),[password,setPassword]=useState('');
 const [people,setPeople]=useState<Person[]>([]),[groups,setGroups]=useState<Group[]>([]),[selected,setSelectedState]=useState(''),[members,setMembers]=useState<Member[]>([]),[families,setFamilies]=useState<Family[]>([]),[wishes,setWishes]=useState<Wish[]>([]),[posts,setPosts]=useState<Post[]>([]),[events,setEvents]=useState<Event[]>([]);
 const [tab,setTab]=useState<'overview'|'members'|'wishes'|'posts'|'draw'|'settings'>(directDraw?'draw':'overview');
 const [groupName,setGroupName]=useState(''),[groupDesc,setGroupDesc]=useState(''),[invite,setInvite]=useState(''),[issuedInvite,setIssuedInvite]=useState('');
 const [dependentName,setDependentName]=useState(''),[familyName,setFamilyName]=useState(''),[wishTitle,setWishTitle]=useState(''),[wishDetails,setWishDetails]=useState(''),[wishLink,setWishLink]=useState(''),[wishPerson,setWishPerson]=useState(''),[postText,setPostText]=useState(''),[postPerson,setPostPerson]=useState('');
 const [pendingInvite,setPendingInvite]=useState(''),[inviteInfos,setInviteInfos]=useState<InviteInfo[]>([]);
 const [security,setSecurity]=useState(false),[recovery,setRecovery]=useState(false);
 const autoJoinRef=useRef('');
 const pendingWish=useRef<{key:string;id:string}|null>(null);
 const sessionOwner=useRef<string|null>(null);
 const selectedRef=useRef('');
 const groupRequest=useRef(0);
 const [loadedGroup,setLoadedGroup]=useState('');
 const setSelected=useCallback((groupId:string)=>{
  if(selectedRef.current===groupId)return;
  selectedRef.current=groupId;
  groupRequest.current++;
  setLoadedGroup('');
  setSelectedState(groupId);
 },[]);
 const [exceptionA,setExceptionA]=useState(''),[exceptionB,setExceptionB]=useState(''),[exceptions,setExceptions]=useState<{person_a:string;person_b:string}[]>([]);
 const active=loadedGroup===selected?groups.find(g=>g.id===selected):undefined;
 const personMap=new Map(members.map(m=>[m.person_id,m.people?.name||people.find(p=>p.id===m.person_id)?.name||'Participante']));
 const orderedMembers=[...members].sort((a,b)=>participantNames.compare(personMap.get(a.person_id)!,personMap.get(b.person_id)!)||a.person_id.localeCompare(b.person_id));
 const primary=people.find(p=>!p.is_dependent);
 const mine=orderedMembers.filter(m=>people.some(p=>p.id===m.person_id));
 const wishOwner=mine.find(m=>m.person_id===wishPerson)?.person_id??mine.find(m=>m.person_id===primary?.id)?.person_id??mine[0]?.person_id??'';
 const organizer=mine.some(m=>m.role==='organizer'&&m.person_id===primary?.id);
 const ownMemberIds=new Set(mine.map(m=>m.person_id));
 const [wishRecipients,setWishRecipients]=useState<string[]>([]);
 const visibleWishMembers=orderedMembers.filter(m=>ownMemberIds.has(m.person_id)||wishRecipients.includes(m.person_id));
 const act=useCallback(async (task:()=>Promise<void>)=>{setBusy(true);setNotice('');try{await task()}catch(e){setNotice(`Erro: ${err(e)}`)}finally{setBusy(false)}},[]);
 const loadCore=useCallback(async()=>{
  const db=supabase();
  const {data:{session}}=await db.auth.getSession();
  if(!session)return;
  const [p,g]=await Promise.all([db.from('people').select('*').eq('owner_id',session.user.id).order('created_at'),db.from('groups').select('*').order('created_at',{ascending:false})]);
  if(sessionOwner.current!==session.user.id)return;
  if(p.error)throw p.error;if(g.error)throw g.error;
  const availableGroups=(g.data||[]) as Group[];
  setPeople(((p.data||[]) as Person[]).sort((a,b)=>participantNames.compare(a.name,b.name)||a.id.localeCompare(b.id)));setGroups(availableGroups);
  if(directDraw&&!selectedRef.current){
   const matchingGroups=availableGroups.filter(group=>group.title==='Natal do Axé'&&group.event_date==='2026-12-25');
   if(matchingGroups.length===1){
    setSelected(matchingGroups[0].id);
    setTab('draw');
   }else{
    setNotice('O Natal do Axé de 25/12/2026 não pôde ser aberto nesta conta. Confira se entrou com a conta cadastrada no grupo.');
   }
  }
 },[directDraw,setSelected]);
 const loadGroup=useCallback(async(gid:string)=>{
  if(!gid||selectedRef.current!==gid)return;
  const request=++groupRequest.current;
  const db=supabase();const [m,f,w,p,e,x,r]=await Promise.all([
   db.from('group_members').select('group_id,person_id,role,family_id,people(id,owner_id,name,is_dependent)').eq('group_id',gid),
   db.from('families').select('*').eq('group_id',gid),db.from('wishes').select('*').eq('group_id',gid).order('created_at',{ascending:false}),
   db.from('posts').select('*').eq('group_id',gid).order('created_at',{ascending:false}),
   db.from('draw_events').select('*').eq('group_id',gid).order('created_at',{ascending:false}),
   db.from('exceptions').select('person_a,person_b').eq('group_id',gid),db.rpc('my_results',{p_group:gid})
  ]);
  if(request!==groupRequest.current)return;
  for(const q of [m,f,w,p,e,x,r])if(q.error)throw q.error;
  setInviteInfos([]);
  setMembers((m.data||[]) as unknown as Member[]);setFamilies((f.data||[]) as Family[]);setWishes((w.data||[]) as Wish[]);setPosts((p.data||[]) as Post[]);setEvents((e.data||[]) as Event[]);setExceptions(x.data||[]);
  setWishRecipients(((r.data??[]) as {recipient:string}[]).map(result=>result.recipient));
  setLoadedGroup(gid);
 },[]);
 const refresh=useCallback(async()=>{await loadCore();if(selected)await loadGroup(selected)},[loadCore,loadGroup,selected]);
 useEffect(()=>{
  try{const db=supabase();setConfig(true);
   const token=new URLSearchParams(window.location.search).get('convite')||sessionStorage.getItem('laco_pending_invite')||'';
   if(/^[0-9a-f]{48}$/.test(token)){setPendingInvite(token);sessionStorage.setItem('laco_pending_invite',token);}
   const {data:{subscription}}=db.auth.onAuthStateChange((event,session)=>{
    const nextUser=session?.user??null;
    if(sessionOwner.current!==(nextUser?.id??null)){
     sessionOwner.current=nextUser?.id??null;
     groupRequest.current++;
     setSelected('');setLoadedGroup('');setPeople([]);setGroups([]);setMembers([]);setIssuedInvite('');
     autoJoinRef.current='';setRecovery(false);setSecurity(false);setNotice('');
    }
    setUser(nextUser);
    if(event==='PASSWORD_RECOVERY'){setRecovery(true);setSecurity(true);}
   });return()=>subscription.unsubscribe();
  }catch{setConfig(false)}
 },[setSelected]);
 useEffect(()=>{
  if(!user||recovery||!pendingInvite||autoJoinRef.current===pendingInvite)return;
  autoJoinRef.current=pendingInvite;
  (async()=>{
   const {data,error}=await supabase().rpc('accept_invite',{p_token:pendingInvite});
   if(sessionOwner.current!==user.id)return;
   if(error){setNotice('Não foi possível usar o convite: '+err(error));autoJoinRef.current='';return;}
   sessionStorage.removeItem('laco_pending_invite');setPendingInvite('');setInvite('');
   window.history.replaceState(null,'',window.location.pathname);
   await loadCore();if(sessionOwner.current!==user.id)return;
   setSelected(data);setTab('overview');setNotice('Você entrou no grupo pelo convite.');
  })().catch(e=>{setNotice(err(e));autoJoinRef.current='';});
 },[user,recovery,pendingInvite,loadCore,setSelected]);
 useEffect(()=>{if(user)loadCore().catch(e=>setNotice(err(e)));else {setGroups([]);setPeople([]);setSelected('')}},[user,loadCore,setSelected]);
 useEffect(()=>{
  if(!user||directDraw||recovery||sessionStorage.getItem(drawReturnKey)!=='1')return;
  sessionStorage.removeItem(drawReturnKey);
  const root=window.location.pathname.replace(/\/?$/,'/');
  window.location.replace(root+'sorteio/');
 },[user,directDraw,recovery]);
 useEffect(()=>{if(user&&selected)loadGroup(selected).catch(e=>setNotice(err(e)))},[selected,user,loadGroup]);
 useEffect(()=>{
  if(!user||!selected||tab!=='wishes')return;
  const update=()=>void loadGroup(selected).catch(e=>setNotice(err(e)));
  update();
  const timer=window.setInterval(update,12000);
  window.addEventListener('focus',update);
  return()=>{window.clearInterval(timer);window.removeEventListener('focus',update);};
 },[selected,tab,user,loadGroup]);
 async function auth(e:FormEvent){e.preventDefault();await act(async()=>{
  const db=supabase();if(authMode==='signup'){
   const {error}=await db.auth.signUp({email,password,options:{data:{name},emailRedirectTo:window.location.origin+window.location.pathname+(pendingInvite?'?convite='+pendingInvite:'')}});if(error)throw error;
   setNotice('Cadastro enviado. Confirme seu e-mail caso a confirmação esteja habilitada.');
  }else{const {error}=await db.auth.signInWithPassword({email,password});if(error)throw error;}
 })}
 async function signInWithGoogle(){await act(async()=>{
  // Guardar o convite nesta aba antes de sair para o Google.
  // O Supabase retorna à origem do Laço; após a sessão ser restaurada,
  // o efeito de ingresso automático consome o convite salvo.
  const token=pendingInvite||new URLSearchParams(window.location.search).get('convite')||'';
  if(/^[0-9a-f]{48}$/.test(token))sessionStorage.setItem('laco_pending_invite',token);
  const pathname=window.location.pathname;
  if(directDraw)sessionStorage.setItem(drawReturnKey,'1');
  const {error}=await supabase().auth.signInWithOAuth({
   provider:'google',
   options:{redirectTo:window.location.origin+(directDraw?pathname.replace(/sorteio\/?$/,''):pathname)},
  });
  if(error){if(directDraw)sessionStorage.removeItem(drawReturnKey);throw error;}
 })}
 async function createGroup(e:FormEvent){e.preventDefault();await act(async()=>{
  const {data,error}=await supabase().rpc('create_group',{p_title:groupName,p_description:groupDesc});if(error)throw error;
  setGroupName('');setGroupDesc('');await loadCore();setSelected(data);setTab('overview');
 })}
 async function join(e:FormEvent){e.preventDefault();await act(async()=>{
  const {data,error}=await supabase().rpc('accept_invite',{p_token:(invite.trim().match(/[0-9a-f]{48}/)?.[0]||invite.trim())});if(error)throw error;
  setInvite('');await loadCore();setSelected(data);setTab('overview');
 })}
 async function changeGroup(fields:Partial<Group>){if(!active)return;await act(async()=>{
  const {error}=await supabase().from('groups').update(fields).eq('id',active.id);if(error)throw error;await refresh();
 })}
 async function deleteDependent(person: Person) {
  if (!user || person.owner_id !== user.id || !person.is_dependent) return;
  if (!window.confirm(`Excluir ${person.name} da sua conta e de todos os grupos? Dados vinculados serão apagados e sorteios afetados serão revogados.`)) return;
  await act(async () => {
   const {data, error} = await supabase().from('people').delete()
    .eq('id', person.id).eq('owner_id', user.id).eq('is_dependent', true)
    .select('id').single();
   if (error || !data) throw error ?? new Error('Não foi possível excluir o dependente.');
   await refresh();
   setNotice('Dependente excluído da sua conta.');
  });
 }
 async function createDependent(e:FormEvent){e.preventDefault();await act(async()=>{
  const {error}=await supabase().from('people').insert({name:dependentName,owner_id:user!.id,is_dependent:true});if(error)throw error;
  setDependentName('');await loadCore();setNotice('Dependente cadastrado.');
 })}
 async function createFamily(e:FormEvent){e.preventDefault();await act(async()=>{
  const {error}=await supabase().rpc('create_and_join_family',{p_group:selected,p_name:familyName});if(error)throw error;
  setFamilyName('');await loadGroup(selected);
 })}
 async function renameFamily(f:Family,newName:string){if(newName.trim()===f.name||!newName.trim())return;await act(async()=>{
  const {error}=await supabase().from('families').update({name:newName.trim()}).eq('id',f.id);if(error)throw error;await refresh();
 })}
 async function deleteFamily(f:Family){
  if(!organizer||members.some(m=>m.family_id===f.id)||!confirm('Excluir a família "'+f.name+'"?'))return;
  await act(async()=>{
   const {error}=await supabase().rpc('delete_empty_family',{p_group:f.group_id,p_family:f.id});
   if(error)throw error;
   await loadGroup(f.group_id);
   setNotice('Família vazia excluída.');
  });
 }
 async function changeFamilyBlock(f:Family,block:boolean){await act(async()=>{
  const {error}=await supabase().rpc('set_family_block',{p_family:f.id,p_block:block});if(error)throw error;await refresh();
 })}
 async function loadInvites(){if(!active)return;await act(async()=>{
  const {data,error}=await supabase().rpc('my_group_invites',{p_group:active.id});if(error)throw error;
  setInviteInfos((data||[]) as InviteInfo[]);
 })}
 async function makePermanentInvite(){await act(async()=>{
  const {data,error}=await supabase().rpc('create_permanent_invite',{p_group:selected});if(error)throw error;
  setIssuedInvite(window.location.origin+window.location.pathname+'?convite='+data);
  const q=await supabase().rpc('my_group_invites',{p_group:selected});if(!q.error)setInviteInfos((q.data||[]) as InviteInfo[]);
  setNotice('Link reutilizável criado. Copie e guarde agora; o token não será mostrado novamente.');
 })}
 async function revokeInvite(id:string){if(!confirm('Revogar esse convite? Ele deixará de aceitar novos participantes.'))return;await act(async()=>{
  const {error}=await supabase().rpc('revoke_invite',{p_id:id});if(error)throw error;
  const q=await supabase().rpc('my_group_invites',{p_group:selected});if(q.error)throw q.error;
  setInviteInfos((q.data||[]) as InviteInfo[]);
  setNotice('Convite revogado.');
 })}
 async function setFamily(person_id:string,family_id:string){await act(async()=>{
  const {error}=await supabase().rpc('set_member_family',{p_group:selected,p_person:person_id,p_family:family_id||null});if(error)throw error;await refresh();
 })}
 async function addDependent(id:string){await act(async()=>{
  const {error}=await supabase().rpc('add_my_dependent',{p_group:selected,p_person:id});if(error)throw error;await refresh();
 })}
 async function removeMember(id:string){if(!confirm('Remover participante? Isso revogará o sorteio atual.'))return;await act(async()=>{
  const {error}=await supabase().from('group_members').delete().eq('group_id',selected).eq('person_id',id);if(error)throw error;await refresh();
 })}
 async function addException(){if(!exceptionA||!exceptionB||exceptionA===exceptionB)return;await act(async()=>{
  const [a,b]=[exceptionA,exceptionB].sort();const {error}=await supabase().from('exceptions').insert({group_id:selected,person_a:a,person_b:b});if(error)throw error;
  setExceptionA('');setExceptionB('');await refresh();
 })}
 async function removeException(a:string,b:string){await act(async()=>{
  const {error}=await supabase().from('exceptions').delete().eq('group_id',selected).eq('person_a',a).eq('person_b',b);if(error)throw error;await refresh();
 })}
 async function createWish(e:FormEvent){e.preventDefault();await act(async()=>{
  if(!wishOwner)throw new Error('Selecione um participante da sua conta.');
  const title=wishTitle.trim(),link=wishLink.trim().replace(/^https?:/i,scheme=>scheme.toLowerCase());
  if(!title||title.length>120)throw new Error('Informe um presente com até 120 caracteres.');
  if(link&&!/^https?:\/\//i.test(link))throw new Error('Use um link que comece com https:// ou deixe o campo em branco.');
  const wish={group_id:selected,person_id:wishOwner,title,details:wishDetails,link};
  const key=JSON.stringify(wish);
  const request=pendingWish.current?.key===key?pendingWish.current:{key,id:crypto.randomUUID()};
  pendingWish.current=request;
  const {error}=await supabase().from('wishes').upsert({id:request.id,...wish},{onConflict:'id',ignoreDuplicates:true});
  if(error)throw error;
  pendingWish.current=null;
  setWishTitle('');setWishDetails('');setWishLink('');
  try {await loadGroup(selected);setNotice('Presente adicionado à lista de desejos.');}
  catch {setNotice('Presente salvo. Reabra o grupo para atualizar a lista.');}
 })}
 async function deleteWish(id:string){await act(async()=>{const {error}=await supabase().from('wishes').delete().eq('id',id);if(error)throw error;await loadGroup(selected)})}
 async function publishPost(e:FormEvent){e.preventDefault();await act(async()=>{
  const {error}=await supabase().from('posts').insert({group_id:selected,person_id:postPerson||primary?.id,body:postText});if(error)throw error;
  setPostText('');await loadGroup(selected);
 })}
 async function makeInvite(){await act(async()=>{
  const {data,error}=await supabase().rpc('create_invite',{p_group:selected,p_max_uses:1,p_expire_days:7});if(error)throw error;
  setIssuedInvite(data);setNotice('Código de convite criado. Ele é mostrado apenas agora.');
 })}
 async function recoverPassword(){
  await act(async()=>{
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))throw new Error('Preencha seu e-mail para recuperar a senha.');
   const {error}=await supabase().auth.resetPasswordForEmail(email.trim(),{redirectTo:window.location.origin+window.location.pathname});
   if(error)throw new Error(accessError(error));
   setNotice('Se houver uma conta para este e-mail, você receberá o link de recuperação.');
  });
 }
 const drawPeople=orderedMembers.map(m=>({id:m.person_id,name:personMap.get(m.person_id) ?? 'Participante'}));
 if(!config)return <main className="auth panel"><h1>✦ Laço</h1><h2>Configuração pendente</h2><p>Crie um projeto Supabase, execute <code>supabase/schema.sql</code> e preencha as variáveis de <code>.env.local</code> conforme README.</p></main>;
 if(!user)return <main className="auth panel"><div className="brand">✦ Laço<span>.</span></div><h1>Amigo oculto, laços de verdade.</h1><p>Organize grupos e sorteios com regras familiares e privacidade.</p><form onSubmit={auth}>{authMode==='signup'&&<label>Seu nome<input value={name} required minLength={2} onChange={e=>setName(e.target.value)}/></label>}<label>E-mail<input type="email" value={email} required onChange={e=>setEmail(e.target.value)}/></label><label>Senha<input type="password" value={password} minLength={8} required onChange={e=>setPassword(e.target.value)}/></label><button disabled={busy}>{authMode==='login'?'Entrar':'Criar conta'}</button></form>{authMode==='login'&&<button type="button" className="link" disabled={busy} onClick={recoverPassword}>Esqueci minha senha</button>}<div className="oauth-divider" aria-hidden="true"><span>ou</span></div><button type="button" className="google-button" disabled={busy} onClick={signInWithGoogle}><svg width="19" height="19" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.27 5.48-4.8 7.18l7.73 6C44.38 38.03 46.98 31.85 46.98 24.55z"/><path fill="#FBBC05" d="M10.53 28.59A14.41 14.41 0 0 1 9.75 24c0-1.6.27-3.15.76-4.59l-7.98-6.19A23.86 23.86 0 0 0 0 24c0 3.87.93 7.52 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.9-5.8l-7.73-6c-2.15 1.45-4.92 2.3-8.17 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.97 6.19C6.51 42.62 14.62 48 24 48z"/></svg>Continuar com Google</button><button className="link" onClick={()=>setAuthMode(authMode==='login'?'signup':'login')}>{authMode==='login'?'Não tenho conta':'Já tenho conta'}</button>{notice&&<p role="status" className="notice">{notice}</p>}</main>;
 return <div className="shell"><header><div className="brand">✦ Laço<span>.</span></div><div className="account"><span>{user.email}</span><button className="mutedButton" onClick={()=>setSecurity(open=>!open)}>Segurança e acesso</button><button className="mutedButton" onClick={()=>supabase().auth.signOut()}>Sair</button></div></header><div className="layout"><aside className="panel sidebar"><h3>Meus grupos</h3>{groups.map(g=><button key={g.id} className={'nav '+(selected===g.id?'active':'')} onClick={()=>{setSelected(g.id);setTab('overview');setIssuedInvite('')}}>{g.title}</button>)}<hr/><form onSubmit={createGroup}><label>Novo grupo<input placeholder="Nome do grupo" minLength={2} required value={groupName} onChange={e=>setGroupName(e.target.value)}/></label><label>Descrição<input value={groupDesc} onChange={e=>setGroupDesc(e.target.value)}/></label><button disabled={busy}>Criar grupo</button></form><hr/><form onSubmit={join}><label>Entrar com convite<input placeholder="Código recebido" value={invite} onChange={e=>setInvite(e.target.value)} required/></label><button disabled={busy}>Entrar</button></form><hr/><h3>Meus dependentes</h3><p>Vinculados à sua conta. Remover de um grupo mantém o cadastro aqui.</p>{people.filter(p=>p.is_dependent).map(p=><div className="item" key={p.id}><p>{p.name}</p><button type="button" className="danger" disabled={busy} onClick={()=>deleteDependent(p)}>Excluir da conta</button></div>)}<form onSubmit={createDependent}><label>Nome do dependente<input value={dependentName} minLength={2} required onChange={e=>setDependentName(e.target.value)}/></label><button disabled={busy}>Cadastrar</button></form></aside><main className="content">{(security||recovery)&&<AccessSecurity key={'access-'+user.id} user={user} recovery={recovery} onDone={()=>{setRecovery(false);setNotice('Senha atualizada.');}} onClose={()=>{setSecurity(false);setRecovery(false);}}/>}<RemovedProtections key={'pending-'+user.id}/>{notice&&<div role="status" className="notice">{notice}<button className="close" onClick={()=>setNotice('')}>×</button></div>}{!active?<section className="panel"><h1>Bem-vindo ao Laço</h1><p>Crie seu primeiro grupo ou entre em um grupo usando um convite recebido.</p><p>Você poderá organizar participantes, desejos, recados e sorteios.</p>{pendingInvite&&<p className="notice">Convite recebido. Seu ingresso será concluído automaticamente após autenticar sua conta.</p>}</section>:<><section className="hero"><div><h1>{active.title}</h1><p>{active.description||'Seu grupo de amigo oculto'}</p></div><span className="pill">{active.drawn_at?'Sorteio realizado':'Preparação'}</span></section><div className="tabs">{([['overview','Visão geral'],['members','Participantes'],['wishes','Desejos'],['posts','Mural'],['draw','Sorteio'],['settings','Configurações']] as const).map(([id,label])=><button key={id} className={tab===id?'active':''} onClick={()=>setTab(id)}>{label}</button>)}</div>
 {tab==='overview'&&<section className="cards"><div className="panel"><h3>Confraternização</h3><p>📅 {active.event_date?short(active.event_date+'T12:00:00'): 'A definir'}</p><p>📍 {active.location||'A definir'}</p><p>🎁 {active.min_value??'Livre'} a {active.max_value??'Livre'} R$</p></div><div className="panel"><h3>Participantes</h3><strong className="big">{members.length}</strong><p>Inclui os dependentes participantes.</p></div><div className="panel"><h3>Sorteio</h3><p>{active.drawn_at?'Resultados individuais disponíveis.':'Aguardando organização.'}</p><button onClick={()=>setTab('draw')}>Abrir sorteio</button></div></section>}
 {tab==='members'&&<section className="panel"><h2>Participantes ({members.length})</h2><p>As famílias valem apenas para este grupo. Só o organizador pode alterar as regras de sorteio entre familiares.</p>{orderedMembers.map(m=><div className="member" key={m.person_id}><div><strong>{personMap.get(m.person_id)}</strong><small>{m.role==='organizer'?'Organizador':m.people?.is_dependent?'Dependente':'Participante'}</small></div>{(organizer||(m.person_id===primary?.id&&!m.people?.is_dependent))&&<div className="controls"><select aria-label="Família" value={m.family_id||''} disabled={busy} onChange={e=>setFamily(m.person_id,e.target.value)}><option value="">Sem família</option>{families.map(f=><option value={f.id} key={f.id}>{f.name}</option>)}</select>{organizer&&m.role!=='organizer'&&<button className="danger" onClick={()=>removeMember(m.person_id)}>Remover</button>}</div>}</div>)}<h3>Adicionar dependente</h3>{people.filter(p=>p.is_dependent&&!members.some(m=>m.person_id===p.id)).map(p=><div className="member" key={p.id}><span>{p.name}</span><button disabled={busy} onClick={()=>addDependent(p.id)}>Incluir</button></div>)}{<><hr/><h3>Criar núcleo familiar</h3><p id="family-draw-notice" className="notice">Novas famílias começam com o bloqueio de sorteios entre seus integrantes. Se quiser permitir algum sorteio entre familiares, peça ao organizador.{!active.blocked_families&&' O bloqueio geral deste grupo está desativado no momento.'}</p><form className="inline" onSubmit={createFamily}><input aria-label="Nome do novo núcleo familiar" aria-describedby="family-draw-notice" placeholder="Ex.: Família Silva" value={familyName} required onChange={e=>setFamilyName(e.target.value)}/><button disabled={busy}>Criar</button></form><hr/><h3>Famílias deste grupo</h3>{organizer&&<p className="fine">Para excluir uma família, retire ou transfira todos os integrantes primeiro.</p>}{families.map(f=><div className="member" key={f.id}><div>{organizer?<input aria-label="Nome da família" key={f.id+f.name} defaultValue={f.name} onBlur={e=>renameFamily(f,e.target.value)}/>:<strong>{f.name}</strong>}</div>{organizer?<label className="check"><input type="checkbox" checked={f.block_draw} disabled={busy} onChange={e=>changeFamilyBlock(f,e.target.checked)}/> Impedir sorteios entre integrantes desta família</label>:<small>{active.blocked_families&&f.block_draw?'Bloqueio familiar ativo':'Bloqueio familiar desativado'}</small>}{organizer&&!members.some(m=>m.family_id===f.id)&&<button type="button" className="danger" disabled={busy} aria-label={'Excluir família '+f.name} onClick={()=>deleteFamily(f)}>Excluir família</button>}</div>)}{organizer&&<><hr/><h3>Exceções entre familiares</h3><div className="inline"><select value={exceptionA} onChange={e=>setExceptionA(e.target.value)}><option value="">Primeira pessoa</option>{orderedMembers.map(m=><option key={m.person_id} value={m.person_id}>{personMap.get(m.person_id)}</option>)}</select><select value={exceptionB} onChange={e=>setExceptionB(e.target.value)}><option value="">Segunda pessoa</option>{orderedMembers.map(m=><option key={m.person_id} value={m.person_id}>{personMap.get(m.person_id)}</option>)}</select><button disabled={busy||!exceptionA||!exceptionB||exceptionA===exceptionB} onClick={addException}>Permitir par</button></div>{exceptions.map(e=><div className="member" key={e.person_a+e.person_b}><span>{personMap.get(e.person_a)} ↔ {personMap.get(e.person_b)}</span><button className="danger" onClick={()=>removeException(e.person_a,e.person_b)}>Remover</button></div>)}</>}</>}</section>}
 {tab==='wishes'&&<section className="panel"><h2>Listas de desejos</h2><p>Você pode gerenciar suas listas. Após o sorteio, também pode consultar a lista de quem tirou.</p><form onSubmit={createWish}><label>Lista de<select value={wishOwner} onChange={e=>setWishPerson(e.target.value)}>{mine.map(m=><option key={m.person_id} value={m.person_id}>{personMap.get(m.person_id)}</option>)}</select></label><label>Presente<input value={wishTitle} maxLength={120} required onChange={e=>setWishTitle(e.target.value)}/></label><label>Detalhes<textarea value={wishDetails} onChange={e=>setWishDetails(e.target.value)}/></label><label>Link de referência (opcional)<input type="url" placeholder="https://" value={wishLink} onChange={e=>setWishLink(e.target.value)}/></label><button disabled={busy||!wishOwner}>Adicionar desejo</button></form><hr/>{visibleWishMembers.map(m=><div key={m.person_id}><h3>{personMap.get(m.person_id)}</h3>{wishes.filter(w=>w.person_id===m.person_id).map(w=><div className="member" key={w.id}><div><strong>{w.title}</strong><p>{w.details}</p>{w.link&&<a href={w.link} target="_blank" rel="noopener noreferrer">Referência</a>}</div>{ownMemberIds.has(w.person_id)&&<button className="danger" onClick={()=>deleteWish(w.id)}>Excluir</button>}</div>)}{!wishes.some(w=>w.person_id===m.person_id)&&<p>Sem desejos cadastrados.</p>}</div>)}</section>}
 {tab==='posts'&&<section className="panel"><h2>Mural de recados</h2><form onSubmit={publishPost}><label>Publicar como<select value={postPerson||primary?.id||''} onChange={e=>setPostPerson(e.target.value)}>{mine.map(m=><option key={m.person_id} value={m.person_id}>{personMap.get(m.person_id)}</option>)}</select></label><label>Mensagem<textarea maxLength={2000} required value={postText} onChange={e=>setPostText(e.target.value)}/></label><button disabled={busy}>Publicar</button></form><hr/>{posts.map(p=><article className="post" key={p.id}><strong>{personMap.get(p.person_id)}</strong><small>{new Date(p.created_at).toLocaleString('pt-BR')}</small><p>{p.body}</p></article>)}</section>}
 {tab==='draw'&&<section className="panel"><h2>Sorteio secreto</h2><p>Somente a pessoa autenticada consegue consultar os resultados dela e de seus dependentes. A tabela de combinações não pode ser consultada diretamente pelo navegador.</p><ProtectedDraw key={active.id} group={active.id} people={drawPeople} onUpdate={refresh} onWishes={()=>setTab('wishes')}/><hr/><h3>Histórico</h3>{events.map(e=><p className="event" key={e.id}>{new Date(e.created_at).toLocaleString('pt-BR')} — {e.event==='draw'?(e.reason||'Sorteio realizado'):e.reason}</p>)}</section>}
 {tab==='settings'&&<section className="panel"><h2>Configurações</h2>{organizer?<><label>Nome<input defaultValue={active.title} key={'title'+active.id} onBlur={e=>{if(e.target.value!==active.title)changeGroup({title:e.target.value})}}/></label><label>Descrição<textarea defaultValue={active.description} key={'desc'+active.id} onBlur={e=>{if(e.target.value!==active.description)changeGroup({description:e.target.value})}}/></label><form key={'date'+active.id} className="inline" onSubmit={e=>{e.preventDefault();const date=new FormData(e.currentTarget).get('event_date');if(typeof date==='string'&&date!==(active.event_date||''))void changeGroup({event_date:date||null});}}><label>Data<input name="event_date" type="date" defaultValue={active.event_date||''}/></label><button type="submit" disabled={busy}>Salvar data</button></form><label>Local<input defaultValue={active.location} key={'place'+active.id} onBlur={e=>changeGroup({location:e.target.value})}/></label><div className="inline"><label>Valor mínimo<input type="number" min="0" defaultValue={active.min_value??''} onBlur={e=>changeGroup({min_value:e.target.value?Number(e.target.value):null})}/></label><label>Valor máximo<input type="number" min="0" defaultValue={active.max_value??''} onBlur={e=>changeGroup({max_value:e.target.value?Number(e.target.value):null})}/></label></div><label className="check"><input type="checkbox" checked={active.blocked_families} onChange={e=>changeGroup({blocked_families:e.target.checked})}/> Impedir sorteios dentro da mesma família</label><ProtectedDraw key={'settings-'+active.id} settings group={active.id} people={drawPeople} onUpdate={refresh} onWishes={()=>setTab('wishes')}/><hr/><h3>Link permanente de convite</h3><p>Compartilhe pelo WhatsApp. Quem abrir o link poderá criar conta ou entrar e será incluído automaticamente no grupo. O link permanece válido até ser revogado.</p><div className="inline"><button disabled={busy} onClick={makePermanentInvite}>Criar link permanente</button><button disabled={busy} className="mutedButton" onClick={loadInvites}>Ver convites criados</button></div>{inviteInfos.map(i=><div className="member" key={i.id}><div><strong>{i.max_uses===null?'Permanente':'Limitado'}</strong><small>{i.used_count} entrada(s) · {i.revoked_at?'Revogado':'Ativo'} · criado em {new Date(i.created_at).toLocaleDateString('pt-BR')}</small></div>{!i.revoked_at&&<button className="danger" onClick={()=>revokeInvite(i.id)}>Revogar</button>}</div>)}<hr/><h3>Convidar pessoa</h3><p>Convite individual, válido por sete dias e um uso.</p><button disabled={busy} onClick={makeInvite}>Gerar convite</button>{issuedInvite&&<div className="result"><strong>Convite gerado (copie agora)</strong><code className="token">{issuedInvite}</code><button onClick={()=>navigator.clipboard.writeText(issuedInvite)}>Copiar código</button></div>}</>:<p>Apenas organizadores podem modificar este grupo.</p>}</section>}
 </>}</main></div><footer>Laço • Aplicação com autenticação Supabase e sorteio protegido no PostgreSQL.</footer></div>
}
