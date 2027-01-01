import { createClient } from '@supabase/supabase-js';
import './style.css';
import './enhance.css';
import './pin-enhance.css';
import './home-enhance.css';
import { gatePin as gatePinV2, promptPinSetup, promptPinVerify } from './features/pin.js';
import { loadBusinessStatuses, checkLiveBusiness, rightsChips, grantedRights } from './features/status.js';
import { createWheel, buildSectors, findSector, confetti } from './features/wheel.js';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const supabase = SUPABASE_URL && SUPABASE_KEY && !SUPABASE_KEY.startsWith('YOUR_')
  ? createClient(SUPABASE_URL, SUPABASE_KEY)
  : null;

const state = { access: null, session: null, profile: null, profileBadges: [], profileTitles: [], directoryQuery: '', directoryOffset: 0, recapData: null, subscription: null, businessConnection: null, businessRights: null, isAdmin: false, isSupportStaff: false, isSupportAdmin: false, page: 'home', pageStack: [], telegramBackButtonBound: false, browserPopstateBound: false, busy: false, streaks: [], businessChats: [], activeBusinessChat: null, businessMessages: [], businessMessagesHasMore: false, businessMessagesLoadingOlder: false, businessMessagesInitialLoaded: false, businessMessagesOldestAt: null, businessChatChannel: null, businessListChannel: null, presenceChannel: null, moderationChannel: null, onlineUserIds: [], notificationChannel: null, notificationCount: 0, menuListenersBound: false, blockedReason: null, friendSearchQuery: '', selectedAdminUserId: null, selectedManagedGroupId: null, avatarRefreshAttempted: new Set(), stickerPreviewUrls: new Map(), stickerPackRefreshTimer: null, selectedStickerPackId: null, groupStickerContext: null, groupStickerPreviewUrls: new Map(), newYearEvent: null, newYearTimer: null, newYearSnowCanvas: null, newYearSnowFrame: null, newYearSnowResize: null, newYearSnowMotionQuery: null, newYearSnowMotionHandler: null, webhookSetupAttempted: false, businessMediaUrlCache: new Map(), messageRefreshInFlight: new Set(), messageRefreshPending: new Set(), messageRefreshTimers: new Map(), businessListRefreshTimer: null, userFilters: { search: '', verified: 'all', premium: 'all', banned: 'all', offset: 0 } };
const app = document.querySelector('#app');
const esc = (v = '') => String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const initials = name => (name || 'F').trim().slice(0, 1).toUpperCase();
let toastTimer = null;
const toast = message => { const el = document.querySelector('.toast'); if (!el) return; clearTimeout(toastTimer); el.textContent = String(message || ''); el.classList.toggle('show', Boolean(message)); if (!message) return; toastTimer = setTimeout(() => { el.classList.remove('show'); el.textContent = ''; }, 3000); };
const applyTheme = theme => { document.documentElement.dataset.theme = ['orange','blue','green','red','violet'].includes(theme) ? theme : 'orange'; };

const ILLUSTRATION_GLYPHS = {
  home:'✦',chats:'⌁','sticker-packs':'▣',sticker:'◇',groups:'♙',support:'✉',assistant:'✧',
  friends:'♧',directory:'◎',requests:'↗',developer:'⌘',premium:'✧',
  fire:'♨','year-recap':'✳',commands:'⌘',wheel:'◌',
  tariffs:'◇',wallet:'◈',music:'♫',steam:'◉',settings:'⚙',users:'◎',achievements:'✦',
  'daily-rewards':'✧',history:'⌁',quotes:'❞',shop:'◆',season:'✦',
};
function featureIllustration(name, alt, className = 'feature-illustration') {
  const safeName = String(name || '').replace(/[^a-z0-9-]/gi, '');
  const glyph = ILLUSTRATION_GLYPHS[safeName] || '✦';
  const fallbackSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><defs><linearGradient id="f" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#b58aff"/><stop offset="1" stop-color="#6332c8"/></linearGradient></defs><rect x="7" y="7" width="114" height="114" rx="28" fill="#171224" stroke="#7550a9" stroke-width="4"/><circle cx="64" cy="64" r="39" fill="url(#f)" opacity=".22"/><text x="64" y="82" text-anchor="middle" font-family="Arial,sans-serif" font-size="54" font-weight="700" fill="#ffd46a">' + glyph + '</text></svg>';
  const fallbackSrc = 'data:image/svg+xml,' + encodeURIComponent(fallbackSvg);
  const priority = String(className).includes('menu-illustration') || String(className).includes('home-feature-art');
  return '<img class="' + esc(className) + '" src="/illustrations/' + safeName + '.svg" width="128" height="128" alt="' + esc(alt || '') + '" loading="eager" decoding="async" fetchpriority="' + (priority ? 'high' : 'auto') + '" data-illustration-name="' + esc(safeName) + '" data-fallback-src="' + esc(fallbackSrc) + '">';
}

function dailyTaskIllustration(task) {
  const code = String(task?.task_code || '').toLowerCase();
  const description = String((task?.title || '') + ' ' + (task?.description || '')).toLowerCase();
  if (/sticker|стикер/.test(code + ' ' + description)) return 'task-sticker';
  if (/photo|фото|изображ/.test(code + ' ' + description)) return 'task-photo';
  if (/command|команд/.test(code + ' ' + description)) return 'task-command';
  if (/quote|цитат/.test(code + ' ' + description)) return 'task-quote';
  if (/referral|invite|приглас|друг/.test(code + ' ' + description)) return 'task-referral';
  if (/activity|active|актив|сообщен/.test(code + ' ' + description)) return 'task-activity';
  if (/bonus|бонус/.test(code + ' ' + description)) return 'task-bonus';
  return 'task-special';
}


let telegramMiniAppReady = false;

function markTelegramMiniAppReady() {
  const webApp = window.Telegram?.WebApp;
  if (!webApp || telegramMiniAppReady) return;
  try {
    webApp.ready();
    telegramMiniAppReady = true;
  } catch (error) {
    console.warn('Telegram Mini App ready:', error?.message || error);
  }
}

function initializeTelegramMiniApp() {
  const webApp = window.Telegram?.WebApp;
  if (!webApp) return;

  const root = document.documentElement;
  const safeInsetNames = ['top', 'right', 'bottom', 'left'];

  const safeNumber = value => {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 && number <= 2000 ? number : 0;
  };

  const updateViewport = () => {
    const stableHeight = safeNumber(webApp.viewportStableHeight);
    const liveHeight = safeNumber(webApp.viewportHeight);
    const fallbackHeight = safeNumber(window.visualViewport?.height || window.innerHeight);
    const stable = stableHeight || liveHeight || fallbackHeight;
    const live = liveHeight || fallbackHeight || stable;

    if (stable > 0) root.style.setProperty('--flamex-viewport-stable-height', stable + 'px');
    if (live > 0) root.style.setProperty('--flamex-viewport-live-height', live + 'px');

    const safeArea = webApp.safeAreaInset || {};
    const contentSafeArea = webApp.contentSafeAreaInset || {};
    for (const side of safeInsetNames) {
      root.style.setProperty('--flamex-safe-area-' + side, safeNumber(safeArea[side]) + 'px');
      root.style.setProperty('--flamex-content-safe-area-' + side, safeNumber(contentSafeArea[side]) + 'px');
    }
  };

  const normalizeTelegramColor = value => {
    if (typeof value !== 'string') return null;
    const color = value.trim();
    return /^#[0-9a-f]{6}$/i.test(color) ? color : null;
  };

  const updateTelegramTheme = () => {
    const params = webApp.themeParams || {};
    const themeVariables = {
      bg_color: '--flamex-telegram-bg-color',
      text_color: '--flamex-telegram-text-color',
      hint_color: '--flamex-telegram-hint-color',
      link_color: '--flamex-telegram-link-color',
      button_color: '--flamex-telegram-button-color',
      button_text_color: '--flamex-telegram-button-text-color',
      secondary_bg_color: '--flamex-telegram-secondary-bg-color',
      header_bg_color: '--flamex-telegram-header-bg-color',
      section_bg_color: '--flamex-telegram-section-bg-color',
      accent_text_color: '--flamex-telegram-accent-text-color',
      destructive_text_color: '--flamex-telegram-destructive-text-color'
    };

    root.dataset.telegramScheme = webApp.colorScheme === 'light' ? 'light' : 'dark';
    for (const [telegramKey, cssVariable] of Object.entries(themeVariables)) {
      const color = normalizeTelegramColor(params[telegramKey]);
      if (color) root.style.setProperty(cssVariable, color);
      else root.style.removeProperty(cssVariable);
    }
  };

  try { webApp.expand?.(); } catch (error) {
    console.warn('Telegram Mini App expand:', error?.message || error);
  }

  updateViewport();
  updateTelegramTheme();
  const startParam = String(webApp.initDataUnsafe?.start_param || '').toLowerCase();
  const requestedPage = String(new URLSearchParams(window.location.search).get('fx_page') || '').toLowerCase();
  if (['support_center','assistant','groups'].includes(requestedPage)) state.page = requestedPage;
  else if (startParam === 'quotes' || startParam === 'quote') state.page = 'commands';

  if (typeof webApp.onEvent === 'function') {
    webApp.onEvent('viewportChanged', updateViewport);
    webApp.onEvent('safeAreaChanged', updateViewport);
    webApp.onEvent('contentSafeAreaChanged', updateViewport);
    webApp.onEvent('themeChanged', updateTelegramTheme);
  }
  if(!state.telegramBackButtonBound&&webApp.BackButton?.onClick){
    webApp.BackButton.onClick(handleMiniAppBack);
    state.telegramBackButtonBound=true;
  }
  if(!state.browserPopstateBound){
    window.addEventListener('popstate',()=>{
      if(!state.pageStack.length)return;
      const previous=state.pageStack.pop();
      navigateTo(previous,{fromPopstate:true});
    });
    state.browserPopstateBound=true;
  }
  syncMiniAppBackButton();

  window.addEventListener('resize', updateViewport, { passive: true });
  window.visualViewport?.addEventListener('resize', updateViewport, { passive: true });
}

initializeTelegramMiniApp();

function stopNewYearSnow(preserveMotionListener = false) {
  if (state.newYearSnowFrame) cancelAnimationFrame(state.newYearSnowFrame);
  if (state.newYearSnowResize) window.removeEventListener('resize', state.newYearSnowResize);
  state.newYearSnowResize = null;
  state.newYearSnowFrame = null;
  if (!preserveMotionListener && state.newYearSnowMotionQuery && state.newYearSnowMotionHandler) {
    if (state.newYearSnowMotionQuery.removeEventListener) state.newYearSnowMotionQuery.removeEventListener('change', state.newYearSnowMotionHandler);
    else state.newYearSnowMotionQuery.removeListener?.(state.newYearSnowMotionHandler);
    state.newYearSnowMotionQuery = null;
    state.newYearSnowMotionHandler = null;
  }
  state.newYearSnowCanvas?.remove();
  state.newYearSnowCanvas = null;
  if (!preserveMotionListener) document.documentElement.classList.remove('new-year-active');
}
function startNewYearSnow() {
  if (state.newYearSnowCanvas || !state.newYearEvent?.active) return;
  const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)') || null;
  if (motionQuery && !state.newYearSnowMotionHandler) {
    state.newYearSnowMotionQuery = motionQuery;
    state.newYearSnowMotionHandler = () => {
      if (motionQuery.matches) stopNewYearSnow(true);
      else startNewYearSnow();
    };
    if (motionQuery.addEventListener) motionQuery.addEventListener('change', state.newYearSnowMotionHandler);
    else motionQuery.addListener?.(state.newYearSnowMotionHandler);
  }
  if (motionQuery?.matches === true) return;
  const canvas = document.createElement('canvas');
  canvas.id = 'flamex-new-year-snow';
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, {
    position: 'fixed', inset: '0', width: '100%', height: '100%',
    pointerEvents: 'none', zIndex: '0', opacity: '0.58',
  });
  document.body.appendChild(canvas);
  state.newYearSnowCanvas = canvas;
  const context = canvas.getContext('2d', { alpha: true });
  if (!context) { canvas.remove(); state.newYearSnowCanvas = null; return; }
  const cores = Number(navigator.hardwareConcurrency || 4);
  const memory = Number(navigator.deviceMemory || 4);
  const lowPower = cores <= 4 || memory <= 4 || window.innerWidth < 430;
  const count = lowPower ? 22 : 46;
  let width = 0, height = 0;
  const flakes = [];
  const resize = () => {
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
    width = Math.max(1, window.innerWidth);
    height = Math.max(1, window.innerHeight);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
  };
  const makeFlake = (initial = false) => ({
    x: Math.random() * width,
    y: initial ? Math.random() * height : -8 - Math.random() * 30,
    radius: 0.7 + Math.random() * (lowPower ? 1.7 : 2.4),
    speed: 0.35 + Math.random() * (lowPower ? 0.9 : 1.55),
    drift: (Math.random() - 0.5) * 0.65,
    phase: Math.random() * Math.PI * 2,
    alpha: 0.25 + Math.random() * 0.55,
  });
  resize();
  for (let i = 0; i < count; i++) flakes.push(makeFlake(true));
  const draw = () => {
    if (!canvas.isConnected || !state.newYearEvent?.active) { stopNewYearSnow(); return; }
    context.clearRect(0, 0, width, height);
    for (const flake of flakes) {
      context.beginPath();
      context.fillStyle = 'rgba(238,247,255,' + flake.alpha + ')';
      context.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2);
      context.fill();
      flake.y += flake.speed;
        flake.x += flake.drift + Math.sin(flake.phase + flake.y / 70) * 0.22;
        if (flake.y > height + 10) Object.assign(flake, makeFlake(false));
        if (flake.x < -10) flake.x = width + 10;
      if (flake.x > width + 10) flake.x = -10;
    }
    state.newYearSnowFrame = requestAnimationFrame(draw);
  };
  const resizeHandler = () => resize();
  state.newYearSnowResize = resizeHandler;
  window.addEventListener('resize', resizeHandler, { passive: true });
  draw();
}
function applyNewYearEventUI() {
  const active = state.newYearEvent?.active === true;
  document.documentElement.classList.toggle('new-year-active', active);
  const banner = document.querySelector('#new-year-event-banner');
  if (banner) {
    banner.hidden = !active;
    banner.innerHTML = active
      ? '<div class="new-year-banner-mark" aria-hidden="true">❄</div><div><b>С Новым 2027 годом! 🎄</b><p>Команда FLAMEXBOT поздравляет тебя с Новым годом! Желаем удачи, новых достижений и отличного настроения!</p><small>NEW YEAR EVENT · 31.12.2026 — 03.01.2027</small></div><span class="new-year-banner-spark" aria-hidden="true">✦</span>'
      : '';
  }
  if (active) startNewYearSnow();
  else stopNewYearSnow();
}
async function refreshNewYearEventStatus() {
  if (!supabase) return;
  const { data, error } = await supabase.rpc('flamexbot_new_year_event_status');
  if (error) {
    console.warn('New Year event status:', error.message);
    return;
  }
  state.newYearEvent = data || { active: false };
  applyNewYearEventUI();
}
function startNewYearEventStatusPolling() {
  if (state.newYearTimer) clearInterval(state.newYearTimer);
  refreshNewYearEventStatus();
  state.newYearTimer = setInterval(refreshNewYearEventStatus, 60_000);
}
function getTelegramGroupContext(initData) {
  if (!initData) return null;
  const params = new URLSearchParams(initData);
  const chatType = params.get('chat_type');
  const chatInstance = params.get('chat_instance');
  if (!['group', 'supergroup'].includes(chatType || '') || !/^-?\d{1,20}$/.test(chatInstance || '')) return null;
  return { chatType, chatInstance };
}

const renderRightsChips = rightsChips;
const avatarHue = name => { let h=0; for(const c of String(name||'F')) h=(h*31+c.charCodeAt(0))%360; return h; };
const avatarFallback = (name,size='') => '<span class="avatar avatar-fallback ' + esc(size) + '" style="--ah:' + avatarHue(name) + '" aria-label="Аватар пользователя">' + esc((name||'F').trim().slice(0,1).toUpperCase()) + '</span>';
const avatar = (url,name,size='') => {
  const value=String(url||'').trim();
  const allowed=/^https?:\/\//i.test(value)||/^blob:|^data:image\//i.test(value)||/^\/(?!\/)/.test(value);
  if(!allowed)return avatarFallback(name,size);
  const eager=/(?:avatar-header|avatar-lg|avatar-xl|avatar-sm|message-avatar|chat-avatar|message-event-avatar)/.test(size);
  return '<img class="avatar ' + esc(size) + '" src="' + esc(value) + '" alt="" loading="' + (eager?'eager':'lazy') + '" decoding="async" referrerpolicy="no-referrer" data-avatar-name="' + esc(name||'F') + '" data-avatar-size="' + esc(size) + '" />';
};
document.addEventListener('error',event=>{
  const image=event.target;
  if(!(image instanceof HTMLImageElement)||image.dataset.imageErrorHandled==='1')return;
  const originalSrc=image.dataset.originalSrc||image.currentSrc||image.src;
  // Retry a transient CDN/network failure once before replacing a real user image.
  // Cache-busting is limited to HTTP(S), so blob/data assets keep their original URL.
  if(image.dataset.imageRetryAttempted!=='1'&&/^https?:\/\//i.test(originalSrc)){
    image.dataset.imageRetryAttempted='1';
    image.dataset.originalSrc=originalSrc;
    try{
      const retryUrl=new URL(originalSrc,document.baseURI);
      retryUrl.searchParams.set('_fx_retry',String(Date.now()));
      image.src=retryUrl.href;
      return;
    }catch(error){
      console.warn('FLAMEXBOT image retry URL failed',error?.message||error);
    }
  }
  image.dataset.imageErrorHandled='1';
  if(image.dataset.illustrationName){
    fetch(originalSrc,{method:'GET',headers:{Range:'bytes=0-0'},cache:'no-store',credentials:'same-origin'}).then(async response=>{
      try{await response.body?.cancel();}catch{}
      if(response.status===404||response.status===410){
        image.src=image.dataset.fallbackSrc||image.src;
        image.classList.add('is-missing-fallback');
        return;
      }
      image.classList.add('asset-load-failed');
      image.title='Не удалось загрузить иллюстрацию: '+image.dataset.illustrationName;
      console.error('FLAMEXBOT illustration load failed',image.dataset.illustrationName,response.status);
    }).catch(error=>{
      image.classList.add('asset-load-failed');
      image.title='Не удалось проверить загрузку иллюстрации';
      console.error('FLAMEXBOT illustration request failed',image.dataset.illustrationName,error?.message||error);
    });
    return;
  }
  if(image.classList.contains('avatar')){
    const name=image.dataset.avatarName||'Пользователь';
    const size=image.dataset.avatarSize||'';
    const fallback=document.createElement('span');
    fallback.className=('avatar avatar-fallback avatar-load-failed '+size).trim();
    fallback.style.setProperty('--ah',String(avatarHue(name)));
    fallback.textContent=(name||'F').trim().slice(0,1).toUpperCase();
    fallback.title='Аватар не загрузился после повторной загрузки';
    fallback.setAttribute('aria-label','Аватар не загрузился: '+name);
    image.replaceWith(fallback);
    console.error('FLAMEXBOT avatar load failed after retry',originalSrc);
  }
},true);
const pinUnlockKey=id=>'flamexbot.pin.unlock.'+id;
// PIN lives on the server (pin-guard edge function): the hash never reaches the browser, lockouts are enforced there.
let pinEnabledCache=null;
async function pinGuard(action,body={}){
  const {data,error}=await supabase.functions.invoke('pin-guard',{body:{action,...body}});
  if(error){let details=null;try{details=await error.context?.json?.();}catch{}const e=new Error(details?.error||error.message||'PIN-сервис недоступен');e.details=details;throw e;}
  return data;
}
let pinLockedUntil=0; // epoch ms, from the server's lockout
async function loadPinStatus(){const d=await pinGuard('status');pinEnabledCache=Boolean(d.enabled);pinLockedUntil=d.locked_until?Date.parse(d.locked_until)||0:0;return pinEnabledCache;}
async function setPin(id,pin,currentPin){const d=await pinGuard('set',{pin,currentPin});pinEnabledCache=true;pinLockedUntil=0;return d;}
async function checkPin(id,pin){try{const d=await pinGuard('verify',{pin});pinLockedUntil=0;return d.ok===true;}catch(error){if(error.details?.reason==='locked')pinLockedUntil=Date.parse(error.details.locked_until)||0;return false;}}
async function removePin(pin){const d=await pinGuard('remove',{pin});pinEnabledCache=false;pinLockedUntil=0;return d;}
async function gatePin(session){const hasPin=await loadPinStatus();return gatePinV2({app,session,hasPin,unlockKey:pinUnlockKey,checkPin,getLockedUntil:()=>pinLockedUntil,onSignOut:()=>supabase.auth.signOut()});}

async function fetchBusinessConnectionForProfile(profile){
  if(!profile?.id)return {data:null,error:null,live:false};
  const live=await checkLiveBusiness(supabase,profile.id);
  if(live?.live===true){
    return {data:{
      is_enabled:live.connected===true,rights:live.rights||{},connected_at:live.connected_at||null,
      updated_at:new Date().toISOString(),connection_id:null,telegram_user_id:profile.telegram_id||null
    },error:null,live:true};
  }
  let cached=await supabase.from('flamexbot_business_connections')
    .select('is_enabled,rights,connected_at,updated_at,reconnected_welcome_pending,connection_id,telegram_user_id')
    .eq('profile_id',profile.id).maybeSingle();
  if(!cached.data&&!cached.error&&profile.telegram_id){
    cached=await supabase.from('flamexbot_business_connections')
      .select('is_enabled,rights,connected_at,updated_at,reconnected_welcome_pending,connection_id,telegram_user_id')
      .eq('telegram_user_id',String(profile.telegram_id)).maybeSingle();
  }
  return {data:cached.data||null,error:live?.error?new Error(live.error):cached.error||new Error('Telegram не подтвердил статус Business-подключения.'),live:false};
}


function bindHomePinSettings(host){
  const id=state.session?.user?.id;
  const form=host.querySelector('#home-pin-settings');
  const remove=host.querySelector('#home-pin-remove');
  if(!id||!form)return;
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    const data=new FormData(form);
    const current=String(data.get('current_pin')||'');
    const pin=String(data.get('pin')||'');
    const confirm=String(data.get('confirm')||'');
    const existing=pinEnabledCache===true;
    if(pin!==confirm){toast('Новые PIN-коды не совпадают');form.classList.remove('is-shaking');void form.offsetWidth;form.classList.add('is-shaking');return;}
    try{await setPin(id,pin,existing?current:undefined);}
    catch(error){toast(error.details?.error==='Current PIN is wrong'||/текущий/i.test(error.message)?'Неверный текущий PIN':(error.message||'Не удалось сохранить PIN'));form.classList.remove('is-shaking');void form.offsetWidth;form.classList.add('is-shaking');return;}
    sessionStorage.setItem(pinUnlockKey(id),'1');
    toast(existing?'PIN-код обновлён':'PIN-код установлен');
    loadPage();
  });
  remove?.addEventListener('click',async()=>{
    if(pinEnabledCache===true){
      const current=prompt('Введите текущий PIN-код');
      if(current===null)return;
      try{await removePin(current);}catch{toast('Неверный PIN-код');return;}
    }
    sessionStorage.removeItem(pinUnlockKey(id));
    toast('Защита PIN отключена');
    loadPage();
  });
}

const mskDateObject = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value+'T12:00:00Z') : new Date(value);
const moscowDateKey = (value = new Date()) => { const p=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(value)); const v=Object.fromEntries(p.map(x=>[x.type,x.value])); return `${v.year}-${v.month}-${v.day}`; };
const formatMskDate = (value,options={day:'numeric',month:'long'}) => new Intl.DateTimeFormat('ru-RU',{...options,timeZone:'Europe/Moscow'}).format(mskDateObject(value));
const formatMskTime = (value = new Date()) => new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'}).format(new Date(value));
const formatMskDateTime = (value,options={day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}) => new Intl.DateTimeFormat('ru-RU',{...options,timeZone:'Europe/Moscow'}).format(new Date(value));

async function checkRequiredAppAccess() {
  const initData = window.Telegram?.WebApp?.initData;
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  const session = sessionData?.session || state.session || null;
  if (sessionError && !session) {
    return { ok: false, reason: "invalid_session", error: "Не удалось обновить сессию. Войди через Telegram ещё раз." };
  }
  state.session = session;
  if (!session?.access_token && !initData) {
    return { ok: false, reason: "telegram_required", error: "Открой FLAMEXBOT через Telegram Mini App." };
  }
  // getSession refreshes the short-lived access token before it is sent to the server.
  const options = session?.access_token
    ? { body: {}, headers: { Authorization: `Bearer ${session.access_token}` } }
    : { body: { initData } };
  const { data, error } = await supabase.functions.invoke("flamexbot-access-check", options);
  if (error) {
    let details = null;
    try { details = await error.context?.json?.(); } catch {}
    return { ...(details || {}), ok: false, error: details?.error || error.message || "Не удалось проверить доступ." };
  }
  return data || { ok: false, reason: "empty_response", error: "Сервер проверки доступа вернул пустой ответ." };
}

function renderSubscriptionGate(access = {}) {
  const telegramRequired = access.reason === "telegram_required";
  const linkRequired = access.reason === "telegram_link_required";
  const technicalError = access.reason === "membership_check_unavailable" || access.reason === "configuration_error" || access.reason === "invalid_telegram_data" || access.ok === false;
  const headline = telegramRequired ? "Открой Mini App в Telegram" : linkRequired ? "Привяжи Telegram к профилю" : technicalError ? "Не удалось проверить доступ" : "Подписка обязательна";
  const description = telegramRequired
    ? "FLAMEXBOT работает только внутри Telegram Mini App. Открой приложение кнопкой в боте."
    : linkRequired
      ? (access.error || "Привяжи Telegram к этому профилю. Текущий аккаунт сохранится — дубликат не создаётся.")
      : technicalError
        ? (access.error || "Сейчас не получилось проверить подписку. Проверь подключение и повтори попытку.")
        : "Чтобы пользоваться FLAMEXBOT, подпишись на официальный канал. После проверки можно будет зарегистрироваться и открыть приложение.";
  app.innerHTML = "<main class=\"subscription-gate\"><div class=\"subscription-gate-card\"><div class=\"subscription-gate-mark\">✦</div><div class=\"eyebrow\">FLAMEXBOT ACCESS</div><h1>" + esc(headline) + "</h1><p>" + esc(description) + "</p>" + (linkRequired ? "<button class=\"primary subscription-channel-link\" type=\"button\" id=\"gate-telegram-link\" data-telegram-link>Привязать Telegram к этому профилю</button>" : "") + "<a class=\"primary subscription-channel-link\" id=\"subscribe-channel\" href=\"https://t.me/flamexbot1\">Открыть канал @flamexbot1 <b>↗</b></a><button class=\"outline subscription-check-button\" type=\"button\" id=\"retry-subscription\">Я подписался — проверить</button><small>Проверка выполняется через Telegram. Без подписки доступ к командам и Mini App закрыт.</small></div></main><div class=\"toast\"></div>";
  document.querySelector("#gate-telegram-link")?.addEventListener("click", () => telegramAuthFlow({ linkCurrent: true }));
  document.querySelector("#subscribe-channel")?.addEventListener("click", event => {
    const webApp = window.Telegram?.WebApp;
    if (webApp?.openTelegramLink) { event.preventDefault(); webApp.openTelegramLink("https://t.me/flamexbot1"); }
  });
  document.querySelector("#retry-subscription")?.addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = "Проверяем подписку…";
    try {
      const fresh = await checkRequiredAppAccess();
      state.access = fresh;
      if (fresh.subscribed === true) {
        if (state.session && fresh.session_matches === true && fresh.registered === true) await boot(state.session);
        else renderAuth({ registration: fresh.registered !== true });
      } else {
        renderSubscriptionGate(fresh);
      }
    } catch (error) {
      renderSubscriptionGate({ reason: "membership_check_unavailable", error: error?.message || "Не удалось проверить подписку." });
    }
  });
  markTelegramMiniAppReady();
}
async function telegramAuthFlow({ linkCurrent = false } = {}) {
  const webApp = window.Telegram?.WebApp;
  const initData = webApp?.initData;
  if (!initData) {
    toast('Открой FLAMEXBOT из Telegram Mini App, чтобы продолжить.');
    return;
  }
  webApp.ready?.();
  webApp.expand?.();
  const button = document.querySelector(linkCurrent ? '[data-telegram-link]' : '#telegram-login');
  const originalButtonHtml = button?.innerHTML || '';
  if (button) {
    button.disabled = true;
    button.classList.add('is-loading');
    if (!linkCurrent) button.innerHTML = '<span class="auth-button-spinner" aria-hidden="true"></span> Проверяем Telegram…';
  }
  try {
    const { data, error } = await supabase.functions.invoke('telegram-auth', { body: { initData } });
    if (error) {
      let message = error.message || 'Ошибка Telegram-входа.';
      try {
        const details = await error.context?.json?.();
        if (details?.reason === 'subscription_required') { renderSubscriptionGate({ reason: 'subscription_required' }); return; }
        if (details?.error) message = details.error;
      } catch {}
      if (error.status === 409) message = 'Эти данные входа уже использованы. Закрой Mini App и открой его заново из Telegram.';
      if (error.status === 401 && /устарели|недействительна/i.test(message)) message = 'Данные Telegram устарели. Закрой Mini App и открой его заново.';
      throw new Error(message);
    }
    if (data?.linked_existing_session) {
      const { data: profile, error: profileError } = await supabase.from('profiles').select('*').eq('id', state.session.user.id).maybeSingle();
      if (profileError) throw profileError;
      state.profile = profile || state.profile;
      const {data:badges}=await supabase.from('profile_badges').select('badge_code').eq('user_id',state.session.user.id);
      state.profileBadges=(badges||[]).map(x=>x.badge_code);
      updateHeaderProfile();
      toast('Telegram успешно привязан к аккаунту.');
      await boot(state.session);
      return;
    }
    if (!data?.token_hash) throw new Error('Сервер не вернул токен входа.');
    const { data: authData, error: authError } = await supabase.auth.verifyOtp({
      token_hash: data.token_hash,
      type: 'magiclink',
    });
    if (authError) throw new Error('Не удалось завершить вход. Повтори авторизацию через Telegram.');
    if (!authData.session) throw new Error('Не удалось открыть сессию. Закрой и заново открой FLAMEXBOT из Telegram.');
    await boot(authData.session);
  } catch (error) {
    const target = document.querySelector('#auth-error');
    if (target) target.textContent = error.message || 'Не удалось войти через Telegram.';
    else toast(error.message || 'Не удалось привязать Telegram.');
  } finally {
    const current = document.querySelector(linkCurrent ? '[data-telegram-link]' : '#telegram-login');
    if (current) {
      current.disabled = false;
      current.classList.remove('is-loading');
      if (current === button && originalButtonHtml) current.innerHTML = originalButtonHtml;
    }
  }
}

function renderBlockedScreen() {
  app.innerHTML=`<main class="blocked-screen"><div class="blocked-icon">⛔</div><div class="eyebrow">ACCOUNT RESTRICTED</div><h1>Доступ ограничен</h1><p>${esc(state.blockedReason||'Этот аккаунт временно заблокирован администрацией FLAMEXBOT.')}</p><button class="outline" id="blocked-logout">Вернуться ко входу</button></main><div class="toast"></div>`;
  document.querySelector('#blocked-logout')?.addEventListener('click',()=>{
    state.blockedReason=null;
    renderAuth();
  });
  markTelegramMiniAppReady();
}

function renderAuth({ registration = false } = {}) {
  const inTelegram = Boolean(window.Telegram?.WebApp?.initData);
  app.innerHTML = `
    <main class="auth-shell">
      <section class="auth-visual">
        <div class="brand"><span class="brand-mark">✦</span> FLAMEXBOT</div>
        <div class="visual-copy"><div class="eyebrow"><i></i> ТВОИ ЛЮДИ — ТВОЯ СВЯЗЬ</div><h1>Не дай<br/>огоньку <em>погаснуть.</em></h1><p>Общайтесь каждый день. Поддерживайте серию вместе. Создавайте историю, которая не прерывается.</p><div class="flame-orbit"><div class="orbit orbit-one"></div><div class="orbit orbit-two"></div><div class="flame">🔥</div><span class="orbit-label label-a">ОДНО СООБЩЕНИЕ В ДЕНЬ</span><span class="orbit-label label-b">ПОДДЕРЖИВАЙ ОГОНЁК</span></div></div>
        <div class="visual-footer">© 2026 FLAMEXBOT <span>СОЗДАНО ДЛЯ ОБЩЕНИЯ</span></div>
      </section>
      <section class="auth-panel"><div class="mobile-brand brand"><span class="brand-mark">✦</span> FLAMEXBOT</div><div class="auth-card">
        <div class="eyebrow">ТВОЁ ПРОСТРАНСТВО НАЧИНАЕТСЯ ЗДЕСЬ</div><h2>${registration ? 'Регистрация в FLAMEXBOT' : 'Войти через Telegram'}</h2><p class="muted">${registration ? 'Создай свой аккаунт прямо в Mini App. Без регистрации пользоваться FLAMEXBOT нельзя.' : 'Один быстрый вход — и все твои переписки, огоньки и настройки будут под рукой.'}</p>
        <button class="telegram-login full" id="telegram-login" ${inTelegram ? '' : 'disabled'}><span>✈</span> ${registration ? 'Зарегистрироваться через Telegram' : 'Продолжить через Telegram'}</button>
        <p class="auth-note">${inTelegram ? 'Подтверди вход, чтобы открыть своё пространство FLAMEXBOT.' : 'Mini App работает внутри Telegram. В браузере авторизация недоступна.'}</p>
        ${inTelegram ? '' : '<a class="primary telegram-return-link" href="https://t.me/Flamexgame">Вернуться в Telegram-бот</a>'}
        <div class="auth-error" id="auth-error"></div>
      </div><div class="panel-bottom">ТВОИ ЛЮДИ. ТВОЯ ИСТОРИЯ. ТВОЙ ОГОНЁК.</div></section>
    </main><div class="toast"></div>`;
  const telegramButton = document.querySelector('#telegram-login');
  telegramButton.addEventListener('click', () => telegramAuthFlow());
  markTelegramMiniAppReady();
}

function navItem(page, icon, label) { return `<button class="nav-item ${state.page === page ? 'selected' : ''}" data-page="${page}"><span>${icon}</span>${label}</button>`; }
function isPremium() { return ['premium','founder'].includes(state.subscription?.plan) && (!state.subscription.expires_at || new Date(state.subscription.expires_at).getTime() > Date.now()); }
function planLabel() { return isPremium()?'PREMIUM':'FREE'; }
async function notifyTelegramAboutAdminAction(targetUserId, action, badgeCode=null, auditId=null) {
  try {
    const {data,error}=await supabase.functions.invoke('flamexbot-user-notify',{
      body:{target_user_id:targetUserId,action,badge_code:badgeCode,audit_id:auditId}
    });
    if(error) {
      console.warn('Telegram admin notification:',error.message);
      toast('Изменение сохранено, но уведомление в Telegram не отправлено.');
      return;
    }
    if(data?.delivered===false) {
      toast(data.reason==='notification_queued'
        ? 'Изменение сохранено. Уведомление уже обрабатывается и будет доставлено из очереди.'
        : 'Изменение сохранено. Бот не смог написать пользователю — он должен хотя бы раз запустить FLAMEXBOT.');
    }
  } catch(error) {
    console.warn('Telegram admin notification:',error?.message||error);
    toast('Изменение сохранено, но уведомление в Telegram не отправлено.');
  }
}
const PAGE_LABELS = {
  home:'Обзор', groups:'Группы', assistant:'Личный помощник', support_center:'Техподдержка', directory:'Все пользователи', year_recap:'Итоги 2026', sticker_pack:'Стикер пак', group_stickers:'Групповой стикер-пак', inbox:'Личные сообщения бота', messages:'Переписки', friends:'Друзья', tariffs:'Тарифы', streaks:'Огоньки',
  missions:'Ежедневные задания', wallet:'Баланс', music:'Музыка', steam:'Steam', about:'О FLAMEXBOT', season_hub:'Сезон', season:'Сезонный пропуск', banners:'Баннеры бота', profile:'Профиль', achievements:'Достижения',
  commands:'Все команды', leaderboard:'Рейтинг сезона', events:'Сезонные события', promos:'Промокоды сезона', promo_admin:'Управление промокодами', season_admin:'Редактор сезона', season_events_admin:'Управление событиями', users:'Управление пользователями', admin_user:'Карточка пользователя', admin:'Админ-панель', wheel_admin:'Колесо фортуны', payments_admin:'Платежи', channel_admin:'Публикации канала'
};
const BADGE_META = {
  verified:{label:'Подтверждён',icon:'✓',className:'verified'},
  administrator:{label:'Администратор',icon:'🛡',className:'administrator'},
  moderator:{label:'Модератор',icon:'⚔',className:'moderator'},
  designer:{label:'Дизайнер',icon:'🎨',className:'designer'},
  creator:{label:'Создатель',icon:'✦',className:'creator'},
  supporter:{label:'Поддержка',icon:'💎',className:'supporter'},
  beta_tester:{label:'Бета-тестер',icon:'🧪',className:'beta'},
  community_manager:{label:'Комьюнити',icon:'🌐',className:'community'},
  partner:{label:'Партнёр',icon:'🤝',className:'partner'},
};
function isFounderProfile(profile=state.profile) {
  if (profile === state.profile || (profile?.id && profile.id === state.session?.user?.id)) {
    return (state.profileTitles || []).includes('developer');
  }
  return (profile?.title_codes || []).includes('developer');
}
function verifiedMarkMarkup(verified=false) {
  return verified ? '<span class="verified-mark" title="Подтверждённый профиль">✓</span>' : '';
}
function badgeMarkup(codes=[],compact=false,includeOwnPremium=true) {
  const unique=[...new Set(Array.isArray(codes)?codes:[])];
  return unique.map(code=>{
    if(['founder','developer','premium'].includes(code))return '';
    const meta=BADGE_META[code];
    if(!meta || (code==='premium' && !includeOwnPremium))return '';
    return '<span class="role-badge badge-'+esc(meta.className)+(compact?' compact':'')+'" title="'+esc(meta.label)+'"><i>'+esc(meta.icon)+'</i><span>'+(compact?'':esc(meta.label))+'</span></span>';
  }).join('');
}
const TITLE_META = {
  developer:{label:'РАЗРАБОТЧИК',icon:'⌘',className:'developer'},
  developer_friend:{label:'ДРУГ РАЗРАБОТЧИКА',icon:'✦',className:'developer-friend'},
  premium:{label:'PREMIUM',icon:'✧',className:'premium'},
};
function titleMarkup(codes=[],compact=false) {
  return [...new Set(Array.isArray(codes)?codes:[])].map(code=>{
    const meta=TITLE_META[code];
    if(!meta)return '';
    return '<span class="profile-title title-'+meta.className+(compact?' compact':'')+'" title="'+meta.label+'"><i>'+meta.icon+'</i><span>'+(compact?'':meta.label)+'</span></span>';
  }).join('');
}
function updateHeaderProfile() {
  const p=state.profile||{};
  const displayName=(p.display_name||p.username||'Пользователь')+(p.show_profile_time===false?'':' · '+formatMskTime()+' МСК');
  const url=p.avatar_url||p.telegram_photo_url;
  const top=document.querySelector('#top-avatar');
  const menu=document.querySelector('#menu-avatar');
  if(top)top.innerHTML=avatar(url,displayName,'avatar-header');
  if(menu)menu.innerHTML=avatar(url,displayName,'avatar-lg avatar-header');
  const name=document.querySelector('#menu-display-name');
  if(name)name.innerHTML=esc(displayName)+verifiedMarkMarkup((isFounderProfile(p)||state.profileBadges.includes('verified'))&&p.show_badges!==false);
  const triggerName=document.querySelector('.profile-trigger-name');
  if(triggerName)triggerName.innerHTML=esc(displayName)+verifiedMarkMarkup((isFounderProfile(p)||state.profileBadges.includes('verified'))&&p.show_badges!==false);
  const badges=document.querySelector('#menu-profile-badges');
  if(badges)badges.innerHTML=badgeMarkup(state.profileBadges)+titleMarkup(state.profileTitles);
}
function closeProfileMenu() {
  const menu=document.querySelector('#profile-menu');
  const trigger=document.querySelector('#profile-menu-trigger');
  if(menu)menu.classList.remove('open');
  if(trigger)trigger.setAttribute('aria-expanded','false');
}
function syncMiniAppBackButton() {
  const button=window.Telegram?.WebApp?.BackButton;
  if(!button)return;
  try {
    if(state.pageStack.length)button.show?.();
    else button.hide?.();
  } catch(error) {
    console.warn('Telegram BackButton state:',error?.message||error);
  }
}
function navigateTo(page, options={}) {
  if(page==='group_stickers'&&!state.groupStickerContext){toast('Открой FLAMEXBOT по ссылке из нужной группы Telegram.');return;}
  if(!PAGE_LABELS[page] || (['users','admin','banners','inbox'].includes(page)&&!state.isAdmin) || (['season_admin','season_events_admin','promo_admin','wheel_admin','payments_admin'].includes(page)&&!isFounderProfile()))return;
  if(page===state.page&&!options.forceReload)return;
  if(!options.fromPopstate){
    state.pageStack.push(state.page);
    try{window.history.pushState({flamexbotMiniApp:true,page},'');}
    catch(error){console.warn('Mini App navigation history:',error?.message||error);}
  }
  if(state.page==='messages'&&page!=='messages'){
    if(state.businessChatChannel){supabase.removeChannel(state.businessChatChannel);state.businessChatChannel=null;}
    if(state.businessListChannel){supabase.removeChannel(state.businessListChannel);state.businessListChannel=null;}
    state.activeBusinessChat=null;
  }
  state.page=page;
  closeProfileMenu();
  const title=document.querySelector('#page-title');
  if(title)title.textContent=PAGE_LABELS[page];
  document.querySelectorAll('[data-page]').forEach(btn=>btn.classList.toggle('selected',btn.dataset.page===page));
  const current=document.querySelector('#page-content');
  if(current){
    const next=document.createElement('section');
    next.id='page-content';
    next.className='page-content page-view page-enter';
    current.replaceWith(next);
  }
  syncMiniAppBackButton();
  loadPage();
}
function handleMiniAppBack() {
  if(state.pageStack.length){
    window.history.back();
    return;
  }
  if(state.page!=='home')navigateTo('home');
}

function renderApp() {
  const p=state.profile||{};
  const profileDisplayName=(p.display_name||p.username||'Пользователь')+(p.show_profile_time===false?'':' · '+formatMskTime()+' МСК');
  const profileAvatar=p.avatar_url||p.telegram_photo_url;
  const items=[
    ['home',featureIllustration('home','Обзор','menu-illustration'),'Обзор','Главная'],
    ['messages',featureIllustration('chats','Переписки','menu-illustration'),'Переписки','Telegram Business'],
    ['groups',featureIllustration('groups','Группы','menu-illustration'),'Группы','Управление Telegram-группами'],
    ['assistant',featureIllustration('assistant','Личный помощник','menu-illustration'),'Личный помощник','Автоответы и подарки Telegram'],
    ['sticker_pack',featureIllustration('sticker-packs','Стикер пак','menu-illustration'),'Стикер пак','Персональные наборы'],
    ['directory',featureIllustration('directory','Все пользователи','menu-illustration'),'Все пользователи','Открытые профили FLAMEXBOT'],
    ...(state.groupStickerContext?[['group_stickers',featureIllustration('sticker','Групповой пак','menu-illustration'),'Групповой пак','Совместный набор текущего чата']]:[]),
    ['friends',featureIllustration('friends','Друзья','menu-illustration'),'Друзья','Заявки и совместные огоньки'],
    ['streaks',featureIllustration('streaks','Огоньки','menu-illustration'),'Огоньки','Общие серии'],
    ['missions',featureIllustration('daily-rewards','Ежедневные задания','menu-illustration'),'Ежедневные задания','Новые задания каждый день'],
    ['season_hub',featureIllustration('season','Сезон','menu-illustration'),'Сезон','Пропуск, рейтинг, события и промокоды'],
    ['wallet',featureIllustration('wallet','Баланс','menu-illustration'),'Баланс','Монеты и пополнение'],
    ['music',featureIllustration('music','Музыка','menu-illustration'),'Музыка','Поиск по названию, исполнителю и тексту'],
    ['steam',featureIllustration('steam','Steam','menu-illustration'),'Steam','Профиль и библиотека игр'],
    ['about',featureIllustration('about','О FLAMEXBOT','menu-illustration'),'О FLAMEXBOT','Проект, разработчик и история обновлений'], 
    ['achievements',featureIllustration('achievements','Достижения','menu-illustration'),'Достижения','Коллекция наград'],
    ['commands',featureIllustration('tools','Все команды','menu-illustration'),'Все команды','Полный список команд'],
    ['tariffs',featureIllustration('tariffs','Тарифы','menu-illustration'),'Тарифы','Подписка и дополнения'],
    ['profile',featureIllustration('profile','Профиль','menu-illustration'),'Профиль','Настройки аккаунта'],
    ['support_center',featureIllustration('support','Техподдержка','menu-illustration'),'Техподдержка',state.isSupportAdmin?'Управление обращениями':'Мои обращения'],
    ...(state.isAdmin?[['users',featureIllustration('users','Управление пользователями','menu-illustration'),'Управление пользователями','Поиск, карточки и действия'],['admin',featureIllustration('settings','Админ-панель','menu-illustration'),'Админ-панель','Управление проектом']]:[])
  ];
  app.innerHTML=`
    <div class="app-layout">
      <main class="main-area">
        <header class="topbar">
          <div class="topbar-brand"><span class="brand-mark">✦</span><span>FLAMEXBOT</span><i class="topbar-divider"></i><span class="topbar-section" id="page-title">${PAGE_LABELS[state.page]||'Обзор'}</span></div>
          <div class="top-right"><span class="top-status"><i></i> Система активна</span>
            <div class="profile-menu-wrap">
              <button type="button" class="profile-menu-trigger" id="profile-menu-trigger" aria-expanded="false" aria-label="Открыть меню профиля">
                <span id="top-avatar">${avatar(profileAvatar,profileDisplayName,'avatar-header')}</span>
                <span class="profile-trigger-name">${esc(profileDisplayName)}${verifiedMarkMarkup(isFounderProfile(p)&&p.show_badges!==false)}</span>
                
                <span class="profile-chevron">⌄</span>
              </button>
              <div class="profile-menu" id="profile-menu">
                <div class="profile-menu-head">
                  <span id="menu-avatar">${avatar(profileAvatar,p.display_name||p.username,'avatar-lg avatar-header')}</span>
                  <div class="profile-menu-identity"><b id="menu-display-name">${esc(profileDisplayName)}${verifiedMarkMarkup(isFounderProfile(p)&&p.show_badges!==false)}</b><div id="menu-profile-badges">${badgeMarkup(state.profileBadges)}</div><small>${state.profile?.show_subscription===false?'':isPremium()?'✦ '+planLabel()+' MEMBER':'FREE MEMBER'}</small></div>
                </div>
                <div class="profile-menu-label">РАЗДЕЛЫ</div>
                <nav class="profile-menu-nav">${items.map(([key,icon,label,sub])=>`<button type="button" class="profile-menu-item ${state.page===key?'selected':''}" data-page="${key}"><span class="menu-item-icon">${icon}</span><span><b>${label}</b><small>${sub}</small></span><i>›</i></button>`).join('')}</nav>
                <div class="profile-menu-footer"><button type="button" class="logout" id="logout"><span>↗</span> Выйти из аккаунта</button><small>FLAMEXBOT · ${new Date().getFullYear()}</small></div>
              </div>
            </div>
          </div>
        </header>
        <section id="new-year-event-banner" class="new-year-event-banner" hidden></section>
        <section class="page-content page-view" id="page-content"></section>
      </main>
    </div>
    <div class="toast"></div>
  `;
  const trigger=document.querySelector('#profile-menu-trigger');
  const menu=document.querySelector('#profile-menu');
  trigger?.addEventListener('click',()=>{
    const opened=menu.classList.toggle('open');
    trigger.setAttribute('aria-expanded',String(opened));
  });
  menu?.querySelectorAll('[data-page]').forEach(btn=>btn.addEventListener('click',()=>navigateTo(btn.dataset.page)));
  document.querySelector('#logout')?.addEventListener('click',async()=>{
    closeProfileMenu();
    if(confirm('Выйти из аккаунта FLAMEXBOT?'))await supabase.auth.signOut();
  });
  if(!state.menuListenersBound){
    document.addEventListener('click',event=>{
      const wrap=document.querySelector('.profile-menu-wrap');
      if(wrap&&!wrap.contains(event.target))closeProfileMenu();
    });
    document.addEventListener('keydown',event=>{if(event.key==='Escape')closeProfileMenu();});
    state.menuListenersBound=true;
  }
  applyNewYearEventUI();
  loadPage();
  if(state.profileClockTimer)clearInterval(state.profileClockTimer);
  state.profileClockTimer=setInterval(()=>{if(state.profile?.show_profile_time!==false)updateHeaderProfile();},60000);
  markTelegramMiniAppReady();
}

async function loadPage() {
  const host=document.querySelector('#page-content');
  if(!host)return;
  const p=state.profile||{};
  host.classList.toggle('is-home-page',state.page==='home');
  host.classList.remove('page-enter');void host.offsetWidth;host.classList.add('page-enter');
  host.innerHTML=`<div class="page-loading"><div class="loader-mark"><span>✦</span><i></i><b></b></div><strong>Загружаем FLAMEXBOT</strong><small>Подготавливаем твоё пространство…</small></div>`;
  try {
    const access = await checkRequiredAppAccess();
    state.access = access;
    if (access.reason === 'banned') {
      state.blockedReason = 'Этот аккаунт временно заблокирован администрацией FLAMEXBOT.';
      await supabase.auth.signOut();
      renderBlockedScreen();
      return;
    }
    if (access.reason === 'invalid_session') {
      await supabase.auth.signOut();
      state.session = null;
      renderAuth({ registration: true });
      return;
    }
    if (access.subscribed !== true) { renderSubscriptionGate(access); return; }
    if (access.registered !== true || access.session_matches !== true) {
      await supabase.auth.signOut();
      state.session = null;
      renderAuth({ registration: access.registered !== true });
      return;
    }
    if(state.page==='home'){
      const [streaks,earned,deletedEvents,editedEvents]=await Promise.all([
        supabase.from('streaks').select('*').or(`user_low.eq.${state.session.user.id},user_high.eq.${state.session.user.id}`).order('current_days',{ascending:false}),
        supabase.from('user_achievements').select('achievement_id',{count:'exact',head:true}).eq('user_id',state.session.user.id),
        supabase.from('flamexbot_business_message_events').select('id',{count:'exact',head:true}).eq('profile_id',state.session.user.id).eq('event_type','deleted'),
        supabase.from('flamexbot_business_message_events').select('id',{count:'exact',head:true}).eq('profile_id',state.session.user.id).eq('event_type','edited')
      ]);
      const deletedCount=deletedEvents.count||0;
      const editedCount=editedEvents.count||0;
      state.streaks=(streaks.data||[]).sort((a,b)=>effectiveStreakDays(b)-effectiveStreakDays(a)).slice(0,5);
      const p=state.profile||{};
      const incomingReferral=new URLSearchParams(window.location.search).get('ref');
      if(incomingReferral&&p.telegram_id){
        const {data:refApplied,error:refApplyError}=await supabase.rpc('apply_flamexbot_referral_code',{p_code:incomingReferral});
        if(refApplyError)toast('Реферальный код: '+refApplyError.message);
        else if(refApplied)toast('🔥 Реферальная награда начислена пригласившему!');
        window.history.replaceState({},'',window.location.pathname+window.location.hash);
      }
      const [{data:referralLinkData,error:refCodeError},{count:referralCount,error:refCountError}]=await Promise.all([
        supabase.functions.invoke('flamexbot-referral-link'),
        supabase.from('flamexbot_referrals').select('id',{count:'exact',head:true}).eq('referrer_id',state.session.user.id)
      ]);
      const referralCode=referralLinkData?.code||null;
      const {data:homeBusinessConnection,error:homeBusinessError}=await fetchBusinessConnectionForProfile(p);
      state.businessConnection=homeBusinessConnection||null;
      const homeBusinessConnected=Boolean(homeBusinessConnection?.is_enabled)&&!homeBusinessError;
      const homeBusinessUnknown=Boolean(homeBusinessError);
      host.innerHTML=`<div class="welcome-row"><div><div class="eyebrow">ТВОЙ FLAMEXBOT</div><h1>С возвращением, ${esc(p.display_name||p.username||'друг')} ${verifiedMarkMarkup((isFounderProfile(p)||state.profileBadges.includes('verified'))&&p.show_badges!==false)} ${badgeMarkup(state.profileBadges,true)}</h1><p class="muted">Твои люди, огоньки, достижения и новые возможности — в одном пространстве.</p></div><div class="date-chip"><span>✦</span> ${formatMskDate(new Date(),{day:'numeric',month:'long',weekday:'long'})}</div></div>
        <div class="home-status-line ${homeBusinessConnected?'is-connected':'is-disconnected'}"><span class="status-dot"></span><span>${homeBusinessConnected?'Telegram Business подключён':homeBusinessUnknown?'Не удалось подтвердить статус Telegram Business':'Telegram Business не подключён'}</span>${homeBusinessConnected?'<button type="button" data-go="profile">Настройки</button>':'<button type="button" data-go="profile">'+(homeBusinessUnknown?'Повторить проверку':'Подключить')+'</button>'}</div>
        <div class="hero-card"><div class="hero-copy"><div class="eyebrow">ТВОЯ ИСТОРИЯ ПРОДОЛЖАЕТСЯ</div><h2>Больше общения.<br/><em>Больше огня.</em></h2><p>Поддерживай связь с близкими, открывай достижения и собирай свою историю в FLAMEXBOT.</p><button class="primary" data-go="messages">Открыть переписки <b>→</b></button></div><div class="hero-fire"><span class="hero-fire-core">🔥</span><span class="fire-glow"></span><span class="fire-orbit fire-orbit-a"></span><span class="fire-orbit fire-orbit-b"></span></div><div class="hero-watermark">FLAME</div></div>
        <div class="stats-grid"><div class="stat-card"><span class="stat-icon">✧</span><small>ТВОЙ ТАРИФ</small><strong>${planLabel()}</strong><span class="stat-foot">Твои возможности</span></div><div class="stat-card"><span class="stat-icon">🔥</span><small>АКТИВНЫЕ ОГОНЬКИ</small><strong>${state.streaks.filter(s=>effectiveStreakDays(s)>0).length}</strong><span class="stat-foot">Общие серии</span></div><div class="stat-card"><span class="stat-icon">🏆</span><small>ДОСТИЖЕНИЯ</small><strong>${earned.count||0}</strong><span class="stat-foot">Открытые награды</span></div></div>
        <button class="home-year-recap-card" id="home-year-recap" type="button"><span class="home-year-recap-art">${featureIllustration('year-recap','Итоги 2026','home-year-recap-illustration')}</span><span class="home-year-recap-copy"><span class="eyebrow">ТВОЙ 2026 · FLAMEXBOT</span><strong>Итоги года</strong><small>Посмотри, каким был твой год, и поделись карточкой</small></span><span class="home-year-recap-arrow" aria-hidden="true">↗</span></button><section class="home-referral-card">
          <div class="home-referral-copy"><span class="eyebrow">ПРИГЛАШАЙ ДРУЗЕЙ</span><h3>1 день Premium за каждого участника</h3><p>Поделись ссылкой. Когда новый участник привяжет Telegram и зарегистрируется, тебе начислится 1 день Premium.</p><small>Приглашено: <b>${referralCount||0}</b></small></div>
          <div class="home-referral-actions"><code>${esc(referralCode||'Код недоступен')}</code><button class="primary small" id="copy-referral" type="button" ${!referralCode?'disabled':''}>Скопировать ссылку</button></div>
        </section>
        <div class="section-heading"><div><div class="eyebrow">ТВОИ СВЯЗИ</div><h3>Огоньки сообщества</h3></div><button class="text-button" data-go="streaks">Все огоньки →</button></div>
        <div class="streak-list">${state.streaks.filter(s=>effectiveStreakDays(s)>0).length?state.streaks.filter(s=>effectiveStreakDays(s)>0).map(s=>`<div class="streak-row"><span class="streak-symbol">🔥</span><div class="streak-info"><b>Общий огонёк</b><small>Серия продолжается</small></div><strong>${effectiveStreakDays(s)} <small>дн.</small></strong></div>`).join(''):'<div class="empty-state">Пока нет активных серий. Найди друга и начните обмениваться сообщениями каждый день.</div>'}</div>
        <div class="home-feature-grid"><button class="home-feature-card" data-go="friends">${featureIllustration('task-referral','Друзья','home-feature-art')}<b>Друзья</b><small>Добавляй близких и зажигай совместные серии</small><i>→</i></button><button class="home-feature-card" data-go="missions">${featureIllustration('daily-rewards','Ежедневные задания','home-feature-art')}<b>Ежедневные задания</b><small>Новые испытания и XP каждый день</small><i>→</i></button><button class="home-feature-card" data-go="season">${featureIllustration('season','Сезонный пропуск','home-feature-art')}<b>Сезонный пропуск</b><small>Открывай награды и прокачивай сезон</small><i>→</i></button><button class="home-feature-card" data-go="wallet">${featureIllustration('wallet','Баланс','home-feature-art')}<b>Баланс</b><small>Монеты, история и пополнение через Stars</small><i>→</i></button><button class="home-feature-card" data-go="achievements">${featureIllustration('achievements','Коллекция достижений','home-feature-art')}<b>Коллекция достижений</b><small>Открывай награды за активность</small><i>→</i></button>${state.isAdmin?'<button class="home-feature-card" data-go="users"><span>👥</span><b>Все пользователи</b><small>Управляй сообществом FLAMEXBOT</small><i>→</i></button>':''}</div>`;
      host.querySelector('#home-year-recap')?.addEventListener('click',()=>{state.page='year_recap';loadPage();});
      host.querySelector('#copy-referral')?.addEventListener('click',async()=>{
        const link=referralLinkData?.link;
        if(!link){toast(refCodeError?.message||referralLinkData?.error||'Реферальная ссылка пока недоступна.');return;}
        try{await navigator.clipboard.writeText(link);toast('Реферальная ссылка бота скопирована!');}
        catch{window.prompt('Скопируй ссылку приглашения',link);}
      });
      if(refCodeError||refCountError)console.warn('Referral panel load:',refCodeError?.message||refCountError?.message);
    } else if(state.page==='tariffs') await renderTariffs(host);
    else if(state.page==='messages') await renderBusinessMessages(host);
    else if(state.page==='groups') await renderGroups(host);
    else if(state.page==='assistant') await renderPersonalAssistant(host);
    else if(state.page==='support_center'){if(state.isAdmin||state.isSupportStaff)await renderSupportCenter(host);else await renderMySupport(host);}
    else if(state.page==='sticker_pack') await renderStickerPack(host);
    else if(state.page==='group_stickers') await renderGroupStickerStudio(host);
    else if(state.page==='friends') await renderFriends(host);
    else if(state.page==='streaks') await renderStreaks(host);
    else if(state.page==='missions') await renderDailyMissions(host);
    else if(state.page==='directory') await renderPublicUsers(host);
    else if(state.page==='year_recap') await renderYearRecap(host);
    else if(state.page==='wallet') await renderWallet(host);
    else if(state.page==='music') await renderMusic(host);
    else if(state.page==='steam') await renderSteam(host);
    else if(state.page==='about') await renderAbout(host);
    else if(state.page==='season_hub') await renderSeasonHub(host);
    else if(state.page==='season') await renderSeasonPass(host);
    else if(state.page==='leaderboard') await renderSeasonLeaderboard(host);
    else if(state.page==='events') await renderSeasonEvents(host);
    else if(state.page==='promos') await renderSeasonPromos(host);
    else if(state.page==='wheel_admin'&&isFounderProfile()) await renderWheelAdmin(host);
    else if(state.page==='payments_admin'&&isFounderProfile()) await renderPaymentJournal(host);
    else if(state.page==='channel_admin'&&isFounderProfile()) await renderChannelAdmin(host);
    else if(state.page==='promo_admin'&&isFounderProfile()) await renderSeasonPromoAdmin(host);
    else if(state.page==='season_events_admin'&&isFounderProfile()) await renderSeasonEventsAdmin(host);
    else if(state.page==='season_admin'&&isFounderProfile()) await renderSeasonAdmin(host);
    else if(state.page==='banners'&&state.isAdmin) await renderBotBanners(host);
    else if(state.page==='profile') await renderProfile(host);
    else if(state.page==='achievements') await renderAchievements(host);
    else if(state.page==='commands') await renderCommands(host);
    else if(state.page==='inbox') await renderBotInbox(host);
    else if(state.page==='users') await renderUsers(host);
    else if(state.page==='admin_user') await renderAdminUser(host);
    else if(state.page==='admin') await renderAdmin(host);
    host.querySelectorAll('[data-go]').forEach(btn=>btn.addEventListener('click',()=>{
      if(btn.dataset.filter==='verified')state.userFilters.verified='verified';
      else if(btn.dataset.filter==='premium')state.userFilters.premium='premium';
      else if(btn.dataset.filter==='banned')state.userFilters.banned='banned';
      navigateTo(btn.dataset.go);
    }));
  } catch(error) {
    console.error('FLAMEXBOT page load failed:',error);
    host.innerHTML=`<section class="load-error"><span>⚠</span><h2>Не удалось загрузить раздел</h2><p>${esc(error?.message||'Проверь соединение и попробуй ещё раз.')}</p><button class="primary" id="retry-page">Повторить загрузку</button></section>`;
    host.querySelector('#retry-page')?.addEventListener('click',()=>navigateTo(state.page));
  }
}

function refreshMissingBusinessAvatars(host) {
  const now=Date.now();
  const due=state.businessChats.filter(chat=>{
    if(state.avatarRefreshAttempted.has(chat.id))return false;
    const refreshed=chat.avatar_refreshed_at?Date.parse(chat.avatar_refreshed_at):0;
    return !Number.isFinite(refreshed)||!refreshed||now-refreshed>=60*60*1000;
  }).slice(0,12);
  if(!due.length)return;
  due.forEach(chat=>state.avatarRefreshAttempted.add(chat.id));
  Promise.all(due.map(async chat=>{
    try{
      const {data,error}=await supabase.functions.invoke('business-chat-send',{body:{action:'refresh_avatar',chat_id:chat.id}});
      if(error||data?.error)throw new Error(data?.error||error?.message||'Avatar refresh failed');
      return {id:chat.id,url:data.photo_url||null,refreshedAt:data.avatar_refreshed_at||new Date().toISOString()};
    }catch(error){
      console.warn('Business avatar refresh failed:',chat.id,error?.message||error);
      setTimeout(()=>state.avatarRefreshAttempted.delete(chat.id),5*60*1000);
      return null;
    }
  })).then(results=>{
    let changed=false;
    results.forEach(result=>{
      if(!result)return;
      const chat=state.businessChats.find(item=>item.id===result.id);
      if(chat){
        chat.avatar_refreshed_at=result.refreshedAt;
        if(chat.photo_url!==result.url){chat.photo_url=result.url;changed=true;}
      }
      state.avatarRefreshAttempted.delete(result.id);
    });
    if(changed&&host.isConnected){
      const list=host.querySelector('.chat-list');
      if(list){list.innerHTML=renderBusinessChatChoices(state.businessChats);bindBusinessChatChoices(host);bindBusinessChatPreferences(host);}
      const active=state.businessChats.find(item=>item.id===state.activeBusinessChat);
      const head=host.querySelector('.chat-head-person');
      if(active&&head)head.innerHTML=avatar(active.photo_url,[active.first_name,active.last_name].filter(Boolean).join(' ')||active.username,'chat-avatar')+head.querySelector('div')?.outerHTML;
      if(state.activeBusinessChat)scheduleBusinessMessagesRefresh(state.activeBusinessChat,120);
    }
    // Next batch runs on the existing 12-second chat-list refresh; keep Telegram/DB load bounded.
  }).catch(error=>console.warn('Business avatar refresh skipped:',error?.message||error));
}

function renderBusinessChatChoices(chats) {
  const q=(document.querySelector('#business-chat-search')?.value||'').trim().toLowerCase();
  const filtered=chats.filter(c=>!q||[c.username,c.first_name,c.last_name].filter(Boolean).join(' ').toLowerCase().includes(q))
    .sort((a,b)=>Number(Boolean(b.is_pinned))-Number(Boolean(a.is_pinned))||Number(Boolean(b.is_favorite))-Number(Boolean(a.is_favorite))||new Date(b.last_message_at)-new Date(a.last_message_at));
  return filtered.length ? filtered.map(c => {
    const name = [c.first_name,c.last_name].filter(Boolean).join(' ') || (c.username ? '@'+c.username : 'Telegram-пользователь');
    const active = state.activeBusinessChat === c.id;
    return `<div class="business-chat-item"><button class="chat-choice ${active ? 'active' : ''}" data-business-chat="${c.id}">${avatar(c.photo_url,name)}<span class="chat-choice-copy"><b>${c.is_pinned?'📌 ':''}${c.is_favorite?'★ ':''}${c.is_muted?'🔕 ':''}${c.antimut_enabled?'🛡 ':''}${esc(name)}</b><small>${c.username ? '@'+esc(c.username)+' · ' : ''}${c.last_message_at ? formatMskDateTime(c.last_message_at,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}) : 'Новый чат'}</small></span>${c.unread_count?'<i class="chat-unread-badge">'+(c.unread_count>99?'99+':c.unread_count)+'</i>':''}</button><button class="chat-pref" data-favorite="${c.id}" title="Избранное">${c.is_favorite?'★':'☆'}</button><button class="chat-pref" data-pin="${c.id}" title="Закрепить">${c.is_pinned?'📌':'⌖'}</button></div>`;
  }).join('') : '<div class="empty-state">Чаты не найдены.</div>';
}

function bindBusinessChatPreferences(root) {
  root.querySelectorAll('[data-favorite],[data-pin]').forEach(btn=>btn.addEventListener('click',async e=>{
    e.stopPropagation();const id=btn.dataset.favorite||btn.dataset.pin;const chat=state.businessChats.find(x=>x.id===id);if(!chat)return;
    const field=btn.dataset.favorite?'is_favorite':'is_pinned';
    const {error}=await supabase.from('flamexbot_business_chat_settings').upsert({profile_id:state.session.user.id,business_chat_id:id,is_favorite:field==='is_favorite'?!chat.is_favorite:Boolean(chat.is_favorite),is_pinned:field==='is_pinned'?!chat.is_pinned:Boolean(chat.is_pinned),last_read_at:chat.last_read_at||null},{onConflict:'profile_id,business_chat_id'});
    if(error){toast('Не удалось сохранить настройку чата');return;}
    await refreshBusinessChatList(document.querySelector('#page-content'));
  }));
}

function bindBusinessSearch(host) {
  const input=host.querySelector('#business-chat-search');if(!input||input.dataset.bound)return;
  input.dataset.bound='1';input.addEventListener('input',()=>{const list=host.querySelector('.chat-list');list.innerHTML=renderBusinessChatChoices(state.businessChats);bindBusinessChatChoices(list);bindBusinessChatPreferences(list);});
}

function bindBusinessChatChoices(root) {
  root.querySelectorAll('[data-business-chat]').forEach(btn => btn.addEventListener('click', () => openBusinessChat(btn.dataset.businessChat)));
}


function scheduleBusinessChatListRefresh(host,delay=240) {
  if(state.businessListRefreshTimer)clearTimeout(state.businessListRefreshTimer);
  state.businessListRefreshTimer=setTimeout(()=>{
    state.businessListRefreshTimer=null;
    if(host?.isConnected)refreshBusinessChatList(host);
  },delay);
}

async function refreshBusinessChatList(host) {
  if (!host.querySelector('.business-inbox')) return;
  const {data,error}=await supabase.functions.invoke('business-chat-send',{body:{action:'list_chats'}});
  if(error||data?.error){
    const list=host.querySelector('.business-inbox .chat-list');
    if(list)list.innerHTML='<div class="empty-state">Не удалось получить чаты: '+esc(data?.error||error?.message||'ошибка')+'</div>';
    return;
  }
  state.businessChats=data?.chats||[];
  const list=host.querySelector('.business-inbox .chat-list');
  if(!list)return;
  list.innerHTML=renderBusinessChatChoices(state.businessChats);
  bindBusinessChatChoices(list);bindBusinessChatPreferences(list);
   refreshMissingBusinessAvatars(host);
}

async function renderBusinessMessageEvents(host,eventType) {
  const uid=state.session.user.id;
  const deleted=eventType==='deleted';
  const title=deleted?'Удалённые сообщения':'Изменённые сообщения';
  const icon=deleted?'🗑️':'✏️';
  host.innerHTML=`<div class="page-heading"><button class="outline small" type="button" id="message-history-back">← К перепискам</button><div class="eyebrow">TELEGRAM BUSINESS · ИСТОРИЯ</div><h1>${icon} ${title}</h1><p class="muted">История сгруппирована по отдельным перепискам.</p></div><div class="message-events-list"><div class="page-loading"><div class="loader-mark"><span>✦</span><i></i><b></b></div><strong>Загружаем историю</strong></div></div>`;
  host.querySelector('#message-history-back')?.addEventListener('click',()=>navigateTo('messages'));
  const list=host.querySelector('.message-events-list');
  const {data:events,error}=await supabase.from('flamexbot_business_message_events')
    .select('id,business_chat_id,telegram_message_id,event_type,original_content,message_type,media_file_id,media_url,original_raw,occurred_at')
    .eq('profile_id',uid).eq('event_type',eventType).order('occurred_at',{ascending:false}).limit(100);
  if(error){list.innerHTML=`<div class="empty-state">Не удалось загрузить историю: ${esc(error.message)}</div>`;return;}
  if(!events?.length){list.innerHTML=`<div class="empty-state">${deleted?'Удалённых сообщений пока нет.':'Изменённых сообщений пока нет.'}</div>`;return;}
  const missingTextPlaceholder='[Текст не был сохранён до получения события об удалении]';
  const visibleEvents=deleted?events.filter(event=>{const raw=event.original_raw||{};const body=String(event.original_content||raw.text||raw.caption||'').trim();return body!==missingTextPlaceholder&&Boolean(body||event.media_url||event.media_file_id||(event.message_type&&event.message_type!=='text'));}):events;
  if(!visibleEvents.length){list.innerHTML='<div class="empty-state">Удалённых сообщений с сохранённым содержимым пока нет.</div>';return;}
  const chatIds=[...new Set(visibleEvents.map(e=>e.business_chat_id))];
  const {data:chats,error:chatError}=await supabase.from('flamexbot_business_chats')
    .select('id,telegram_chat_id,username,first_name,last_name,photo_url').eq('profile_id',uid).in('id',chatIds);
  if(chatError){list.innerHTML=`<div class="empty-state">Не удалось загрузить переписки: ${esc(chatError.message)}</div>`;return;}
  const chatMap=new Map((chats||[]).map(c=>[c.id,c]));
  const currentMessageMap=new Map();
  if(!deleted){
    const messageIds=[...new Set(visibleEvents.map(e=>e.telegram_message_id))];
    const {data:currentMessages,error:currentError}=await supabase.from('flamexbot_business_messages')
      .select('business_chat_id,telegram_message_id,content,message_type')
      .eq('direction','inbound').in('business_chat_id',chatIds).in('telegram_message_id',messageIds);
    if(currentError){list.innerHTML=`<div class="empty-state">Не удалось загрузить актуальные версии: ${esc(currentError.message)}</div>`;return;}
    (currentMessages||[]).forEach(m=>currentMessageMap.set(m.business_chat_id+':'+m.telegram_message_id,m));
  }
  const paths=[...new Set(visibleEvents.map(e=>e.media_url).filter(Boolean))];
  const mediaUrlMap={};
  if(paths.length){
    try{
      const {data:signed,error:signedError}=await supabase.storage.from('flamex-business-media').createSignedUrls(paths,3600);
      if(!signedError)for(const item of signed||[])if(item.path&&item.signedUrl)mediaUrlMap[item.path]=item.signedUrl;
    }catch(error){console.warn('Message event media preview:',error?.message||error);}
  }
  const grouped=new Map();
  visibleEvents.forEach(event=>{if(!grouped.has(event.business_chat_id))grouped.set(event.business_chat_id,[]);grouped.get(event.business_chat_id).push(event);});
  list.innerHTML=[...grouped.entries()].map(([chatId,chatEvents])=>{
    const chat=chatMap.get(chatId)||{};
    const chatName=[chat.first_name,chat.last_name].filter(Boolean).join(' ')||(chat.username?'@'+chat.username:'Telegram-пользователь');
    const cards=chatEvents.map(event=>{
      const raw=event.original_raw||{};
      const mediaType=event.message_type||'text';
      const mediaUrl=mediaUrlMap[event.media_url]||'';
      const mediaName=raw.document?.file_name||raw.audio?.file_name||raw.video?.file_name||raw.animation?.file_name||'Вложение';
      let media='';
      if(mediaUrl&&mediaType==='photo')media=`<a class="event-media" href="${esc(mediaUrl)}" target="_blank" rel="noopener"><img src="${esc(mediaUrl)}" loading="lazy" alt="Фото из сообщения"/></a>`;
      else if(mediaUrl&&['video','video_note','animation'].includes(mediaType))media=`<video class="event-video" controls preload="metadata" src="${esc(mediaUrl)}"></video>`;
      else if(mediaUrl&&['voice','audio'].includes(mediaType))media=`<audio class="event-audio" controls preload="metadata" src="${esc(mediaUrl)}"></audio>`;
      else if(mediaUrl&&mediaType==='sticker')media=`<img class="event-sticker" src="${esc(mediaUrl)}" loading="lazy" alt="Стикер из сообщения"/>`;
      else if(mediaType!=='text')media=`<div class="event-attachment">📎 ${esc(mediaName)} · ${esc(mediaType)}${!mediaUrl?' · файл недоступен':''}</div>`;
      const body=event.original_content||raw.text||raw.caption||'';
      const current=currentMessageMap.get(event.business_chat_id+':'+event.telegram_message_id);
      const currentMarkup=!deleted&&current?`<div class="message-event-current"><small>Текущая версия</small><div>${current.content?esc(current.content):'<span class="muted">Текст отсутствует</span>'}</div></div>`:'';
      return `<article class="message-event-card ${deleted?'is-deleted':'is-edited'}">
        <div class="message-event-top">${avatar(chat.photo_url,chatName,'message-event-avatar')}<span class="message-event-icon">${deleted?'🗑️':'✏️'}</span><div><b>${esc(chatName)}</b><small>${chat.username?'@'+esc(chat.username)+' · ':''}${deleted?'Сообщение удалено':'Сохранена предыдущая версия'} · #${esc(event.telegram_message_id)}</small></div><time>${formatMskDateTime(event.occurred_at,{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}</time></div>
        <div class="message-event-content"><small>${deleted?'Удалённое сообщение':'Было'}</small><div>${body?esc(body):'<span class="muted">Текст отсутствует</span>'}</div></div>${media}${currentMarkup}
        <div class="message-event-footer"><span>${deleted?'Удалено в Telegram':'Отредактировано в Telegram'}</span><small>Только входящее сообщение</small></div>
      </article>`;
    }).join('');
    return `<details class="message-event-chat"><summary>${avatar(chat.photo_url,chatName)}<span>${esc(chatName)}</span><small>${chatEvents.length} ${deleted?'удалённых':'изменённых'}</small></summary><div class="message-event-chat-list">${cards}</div></details>`;
  }).join('');
}

async function renderBusinessMessages(host) {
  if (state.businessListChannel) {
    await supabase.removeChannel(state.businessListChannel);
    state.businessListChannel = null;
  }
  const uid = state.session.user.id;
  const {data:chatData,error}=await supabase.functions.invoke('business-chat-send',{body:{action:'list_chats'}});
  if(error||chatData?.error){
    host.innerHTML = `<div class="page-heading"><div class="eyebrow">TELEGRAM BUSINESS</div><h1>Переписки</h1></div><div class="empty-state">${esc(chatData?.error||error?.message||'Не удалось загрузить чаты')}</div>`;
    return;
  }
  state.businessChats=chatData?.chats||[];
  const connection=chatData?.connection;
  const connected = Boolean(connection?.is_enabled);
  state.businessRights = connection?.rights || {};
  host.innerHTML = `<div class="page-heading"><div class="eyebrow">ПЕРЕПИСКИ TELEGRAM BUSINESS</div><h1>Переписки</h1><p class="muted">Все диалоги синхронизируются через Telegram Business. Сообщения отправляются от имени подключённого аккаунта — только в пределах выданных Telegram разрешений.</p><button class="outline small" type="button" data-go="inbox">✉ Личные сообщения бота</button></div><div class="message-archive-tabs"><button class="outline small" type="button" data-message-history="deleted">🗑️ Удалённые сообщения</button><button class="outline small" type="button" data-message-history="edited">✏️ Изменённые сообщения</button></div>
    <div class="business-inbox-status ${connected ? 'online' : ''}"><span></span><div><b>${connected ? 'Telegram Business подключён' : 'Telegram Business не подключён'}</b><small>${connected ? 'Список диалогов обновляется автоматически.' : 'Подключи FLAMEXBOT в Telegram → Настройки → Telegram Business → Чат-боты.'}</small></div></div>
    <div class="business-inbox-tools"><input id="business-chat-search" type="search" placeholder="Найти диалог по имени"/></div><div class="chat-layout business-inbox"><aside class="chat-list">${renderBusinessChatChoices(state.businessChats)}</aside>
    <section class="chat-window" id="business-chat-window"><div class="chat-placeholder"><span>✈</span><b>Твои переписки</b><small>Выбери диалог, чтобы открыть историю сообщений и настройки.</small></div></section></div>`;
  host.querySelectorAll('[data-message-history]').forEach(button=>button.addEventListener('click',()=>renderBusinessMessageEvents(host,button.dataset.messageHistory)));
  bindBusinessChatChoices(host);bindBusinessChatPreferences(host);bindBusinessSearch(host);
  refreshMissingBusinessAvatars(host);
  if(state.businessChatListPollTimer){clearInterval(state.businessChatListPollTimer);state.businessChatListPollTimer=null;}
  state.businessChatListPollTimer=setInterval(()=>{if(state.page==='messages'&&!document.hidden)refreshBusinessChatList(host);},12000);
  state.businessListChannel = supabase.channel(`business-chat-list-${uid}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'flamexbot_business_chats', filter: `profile_id=eq.${uid}` }, () => scheduleBusinessChatListRefresh(host))
    .subscribe(status => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') toast('Не удалось подключить обновление переписок');
    });
  // The initial chat list is already populated above; realtime keeps it current.
}

function openBusinessMediaViewer(url,type) {
  if(!url)return;
  document.querySelector('.business-media-viewer')?.remove();
  const overlay=document.createElement('div');
  overlay.className='business-media-viewer';
  const safeUrl=esc(url);
  let media='';
  if(type==='video')media='<video class="media-viewer-content" controls autoplay playsinline src="'+safeUrl+'"></video>';
  else media='<img class="media-viewer-content" src="'+safeUrl+'" alt="Просмотр вложения"/>';
  overlay.innerHTML='<button type="button" class="media-viewer-close" aria-label="Закрыть">×</button><div class="media-viewer-stage">'+media+'</div><a class="media-viewer-open" href="'+safeUrl+'" target="_blank" rel="noopener">Открыть оригинал ↗</a>';
  const close=()=>{const video=overlay.querySelector('video');if(video)video.pause();overlay.remove();document.removeEventListener('keydown',onKey);};
  const onKey=event=>{if(event.key==='Escape')close();};
  overlay.addEventListener('click',event=>{if(event.target===overlay||event.target.classList.contains('media-viewer-stage'))close();});
  overlay.querySelector('.media-viewer-close')?.addEventListener('click',close);
  document.addEventListener('keydown',onKey);
  document.body.appendChild(overlay);
}

function bindBusinessMediaViewer(list) {
  list.querySelectorAll('[data-media-viewer]').forEach(control=>control.addEventListener('click',event=>{
    event.preventDefault();
    const type=control.dataset.mediaViewer;
    const url=control.dataset.mediaUrl||control.getAttribute('href');
    openBusinessMediaViewer(url,type);
  }));
}

function bindBusinessMessageActions(list) {
  list.querySelectorAll('[data-copy-message]').forEach(button=>button.addEventListener('click',async()=>{
    const value=button.getAttribute('data-copy-message')||'';
    try{
      if(navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
      else {
        const field=document.createElement('textarea');field.value=value;field.style.position='fixed';field.style.opacity='0';
        document.body.appendChild(field);field.select();const copied=document.execCommand('copy');field.remove();
        if(!copied)throw new Error('copy unavailable');
      }
      const previous=button.textContent;button.textContent='Скопировано';button.disabled=true;
      setTimeout(()=>{button.textContent=previous;button.disabled=false;},1200);
    }catch{toast('Не удалось скопировать текст.');}
  }));
}

function renderBusinessBubble(message, mediaUrl = '') {
  const mine = message.direction === 'outbound';
  const chat=state.businessChats.find(item=>item.id===state.activeBusinessChat);
  const chatName=[chat?.first_name,chat?.last_name].filter(Boolean).join(' ')||chat?.username||'Telegram-пользователь';
  const senderAvatar=mine?avatar(state.profile?.avatar_url||state.profile?.telegram_photo_url,state.profile?.display_name||state.profile?.username||'Ты','message-avatar mine-avatar'):avatar(chat?.photo_url,chatName,'message-avatar');
  if (message.deleted_at) return '';
  const content = message.content || '';
  const raw = message.raw || {};
  const mediaName = raw.document?.file_name || raw.audio?.file_name || raw.video?.file_name || raw.animation?.file_name || 'Вложение';
  const mediaSize = [raw.document?.file_size,raw.audio?.file_size,raw.video?.file_size,raw.animation?.file_size].find(Boolean);
  const mediaSizeLabel = mediaSize ? ' · '+(mediaSize/1024/1024).toFixed(1)+' МБ' : '';
  const mediaType = message.message_type || 'text';
  let media = '';
  if (mediaType !== 'text' && !message.deleted_at) {
    if (mediaUrl && mediaType === 'photo') media = `<a class="business-media-preview" href="${esc(mediaUrl)}" data-media-viewer="image" aria-label="Открыть фото"><img src="${esc(mediaUrl)}" loading="lazy" alt="Фото"/></a>`;
    else if (mediaUrl && ['animation','sticker'].includes(mediaType)) media = `<a class="business-media-preview business-animation-preview" href="${esc(mediaUrl)}" data-media-viewer="image" aria-label="Открыть ${mediaType==='sticker'?'стикер':'GIF-анимацию'}"><img src="${esc(mediaUrl)}" loading="lazy" alt="${mediaType==='sticker'?'Стикер':'GIF-анимация'}"/></a>`;
    else if (mediaUrl && ['video','video_note'].includes(mediaType)) media = `<div class="business-video-wrap"><video class="business-video-preview" controls playsinline preload="metadata" src="${esc(mediaUrl)}"></video><button type="button" class="media-expand-button" data-media-viewer="video" data-media-url="${esc(mediaUrl)}">Развернуть видео</button></div>`;
    else if (mediaUrl && ['audio','voice'].includes(mediaType)) media = `<div class="business-audio-card"><span>${mediaType==='voice'?'🎙 Голосовое сообщение':'🎵 Аудио'}</span><audio class="business-audio-preview" controls preload="metadata" src="${esc(mediaUrl)}"></audio></div>`;
    else if (mediaUrl) media = `<a class="business-file-link" href="${esc(mediaUrl)}" target="_blank" rel="noopener" download="${esc(mediaName)}"><span>📎</span><span><b>${esc(mediaName)}</b><small>${esc(mediaType.toUpperCase())}${mediaSizeLabel}</small></span><span>↓</span></a>`;
    else media = `<div class="business-media-note">Вложение: ${esc(mediaType)}${message.media_file_id ? ' · получено от Telegram' : ''}</div>`;
  }
  const reply = message.reply_to_message_id ? `<div class="reply-reference">↪ Ответ на сообщение #${message.reply_to_message_id}</div>` : '';
  const replyButton = !message.deleted_at && message.telegram_message_id ? `<button type="button" class="reply-message" data-reply-to="${message.telegram_message_id}">Ответить</button>` : '';
  const copyButton = content && !message.deleted_at ? `<button type="button" class="copy-message" data-copy-message="${esc(content)}">Копировать</button>` : '';
  const deliveryStatus = mine ? '<span class="message-delivery-status" title="Сообщение сохранено после успешной отправки">✓ Отправлено</span>' : '';
  const bubble = `<div class="bubble ${mine ? 'mine' : ''}">${reply}${content ? `<div>${esc(content)}</div>` : ''}${media}<div class="bubble-footer"><small>${formatMskTime(message.created_at)}</small><span class="bubble-actions">${deliveryStatus}${copyButton}${replyButton}</span></div></div>`;
  return mine?`<div class="bubble-row mine">${bubble}${senderAvatar}</div>`:`<div class="bubble-row">${senderAvatar}${bubble}</div>`;
}


function scheduleBusinessMessagesRefresh(chatId,delay=180) {
  const old=state.messageRefreshTimers.get(chatId);
  if(old)clearTimeout(old);
  const timer=setTimeout(()=>{
    state.messageRefreshTimers.delete(chatId);
    refreshBusinessMessages(chatId);
  },delay);
  state.messageRefreshTimers.set(chatId,timer);
}
async function refreshBusinessMessages(chatId) {
  if(state.messageRefreshInFlight.has(chatId)){
    state.messageRefreshPending.add(chatId);
    return;
  }
  state.messageRefreshInFlight.add(chatId);
  try{await refreshBusinessMessagesNow(chatId);}
  finally{
    state.messageRefreshInFlight.delete(chatId);
    if(state.messageRefreshPending.delete(chatId))scheduleBusinessMessagesRefresh(chatId,120);
  }
}

function compareBusinessMessages(a,b) {
  const dateOrder=String(a.created_at||"").localeCompare(String(b.created_at||""));
  return dateOrder || String(a.id||"").localeCompare(String(b.id||""));
}

async function refreshBusinessMessagesNow(chatId) {
  if (state.activeBusinessChat !== chatId) return;
  const list=document.querySelector("#business-message-list");
  if(!list)return;
  const initialLoad=!state.businessMessagesInitialLoaded;
  const oldScrollTop=list.scrollTop;
  const wasNearBottom=list.scrollHeight-list.scrollTop-list.clientHeight<140;
  const {data:messageData,error}=await supabase.functions.invoke('business-chat-send',{body:{action:'list_messages',chat_id:chatId}});
  if(state.activeBusinessChat!==chatId)return;
  if(error||messageData?.error){list.innerHTML='<div class="empty-state">'+esc(messageData?.error||error?.message||'Не удалось загрузить сообщения')+'</div>';return;}
  const newest=messageData?.messages||[];
  const previousIds=new Set((state.businessMessages||[]).map(message=>message.id));
  const hasNewMessages=newest.some(message=>!previousIds.has(message.id));
  const byId=new Map();
  [...(state.businessMessages||[]),...newest].forEach(message=>byId.set(message.id,message));
  state.businessMessages=[...byId.values()].sort(compareBusinessMessages);
  if(initialLoad)state.businessMessagesHasMore=Boolean(messageData?.has_more);
  state.businessMessagesOldestAt=state.businessMessages[0]?.created_at||null;
  state.businessMessagesInitialLoaded=true;

  const latestInbound=state.businessMessages.filter(m=>m.direction==="inbound")
    .reduce((latest,m)=>!latest||new Date(m.created_at)>new Date(latest)?m.created_at:latest,null);
  const openChat=state.businessChats.find(chat=>chat.id===chatId);
  if(!document.hidden&&latestInbound&&(!openChat?.last_read_at||new Date(latestInbound)>new Date(openChat.last_read_at))){
    const readAt=new Date().toISOString();
    const {error:readError}=await supabase.from("flamexbot_business_chat_settings")
      .upsert({profile_id:state.session.user.id,business_chat_id:chatId,last_read_at:readAt},{onConflict:"profile_id,business_chat_id"});
    if(!readError){
      if(openChat){openChat.last_read_at=readAt;openChat.unread_count=0;}
      document.querySelector('[data-business-chat="'+chatId+'"] .chat-unread-badge')?.remove();
    }
  }
  await renderBusinessMessagesList(chatId,{
    scrollToBottom:initialLoad||(hasNewMessages&&wasNearBottom),
    scrollTop:oldScrollTop
  });
}

async function loadOlderBusinessMessages(chatId) {
  if(state.activeBusinessChat!==chatId||state.businessMessagesLoadingOlder||!state.businessMessagesHasMore)return;
  const cursor=state.businessMessages[0];
  const list=document.querySelector("#business-message-list");
  if(!cursor||!list)return;
  const scrollHeightBefore=list.scrollHeight;
  const scrollTopBefore=list.scrollTop;
  state.businessMessagesLoadingOlder=true;
  const button=list.querySelector("#business-load-older");
  if(button){button.disabled=true;button.textContent="Загружаю…";}
  const cursorFilter="created_at.lt."+cursor.created_at+",and(created_at.eq."+cursor.created_at+",id.lt."+cursor.id+")";
  const {data,error}=await supabase.from("flamexbot_business_messages")
    .select("id,telegram_message_id,direction,content,message_type,media_file_id,media_url,reply_to_message_id,created_at,deleted_at,raw")
    .eq("business_chat_id",chatId).or(cursorFilter)
    .order("created_at",{ascending:false}).order("id",{ascending:false}).limit(100);
  if(state.activeBusinessChat!==chatId){state.businessMessagesLoadingOlder=false;return;}
  if(error){
    state.businessMessagesLoadingOlder=false;
    toast("Не удалось загрузить предыдущие сообщения: "+error.message);
    if(button){button.disabled=false;button.textContent="Загрузить предыдущие сообщения";}
    return;
  }
  const older=(data||[]).reverse();
  const byId=new Map();
  [...older,...state.businessMessages].forEach(message=>byId.set(message.id,message));
  state.businessMessages=[...byId.values()].sort(compareBusinessMessages);
  state.businessMessagesHasMore=(data||[]).length===100;
  state.businessMessagesOldestAt=state.businessMessages[0]?.created_at||null;
  state.businessMessagesLoadingOlder=false;
  await renderBusinessMessagesList(chatId,{
    preserveScroll:true,
    scrollHeightBefore,
    scrollTopBefore
  });
}

async function renderBusinessMessagesList(chatId,scrollOptions={}) {
  if(state.activeBusinessChat!==chatId)return;
  const list=document.querySelector("#business-message-list");
  if(!list)return;
  const query=(document.querySelector("#business-message-search")?.value||"").trim().toLowerCase();
  const visible=state.businessMessages.filter(message=>!message.deleted_at).filter(message=>{
    if(!query)return true;
    const raw=message.raw||{};
    const fileName=raw.document?.file_name||raw.audio?.file_name||raw.video?.file_name||raw.animation?.file_name||"";
    return [message.content,fileName,message.message_type].filter(Boolean).join(" ").toLowerCase().includes(query);
  });
  const mediaUrls={};
  const mediaPaths=[...new Set(visible.filter(message=>message.media_url).map(message=>message.media_url))];
  const missingPaths=mediaPaths.filter(path=>{
    const cached=state.businessMediaUrlCache.get(path);
    return !cached||typeof cached!=="object"||cached.expiresAt<Date.now()+60000;
  });
  if(missingPaths.length){
    try{
      const {data,error}=await supabase.storage.from("flamex-business-media").createSignedUrls(missingPaths,3600);
      if(!error)for(const item of data||[])if(item.path&&item.signedUrl){
        state.businessMediaUrlCache.set(item.path,{url:item.signedUrl,expiresAt:Date.now()+55*60*1000});
      }
    }catch(error){console.warn("Business media preview:",error?.message||error);}
  }
  visible.forEach(message=>{
    if(!message.media_url)return;
    const cached=state.businessMediaUrlCache.get(message.media_url);
    const url=typeof cached==="string"?cached:cached?.url;
    if(url)mediaUrls[message.id]=url;
  });
  const loadOlderMarkup=state.businessMessagesHasMore
    ? '<button type="button" class="load-older-messages" id="business-load-older" '+(state.businessMessagesLoadingOlder?'disabled':'')+'>'+
      (state.businessMessagesLoadingOlder?'Загружаю…':'Загрузить предыдущие сообщения')+'</button>'
    : "";
  const messagesMarkup=visible.map(message=>renderBusinessBubble(message,mediaUrls[message.id]||"")).join("")
    || '<div class="chat-placeholder"><b>Сообщений не найдено</b><small>Измени поисковый запрос или загрузи более раннюю историю.</small></div>';
  list.innerHTML=loadOlderMarkup+messagesMarkup;
  list.querySelector("#business-load-older")?.addEventListener("click",()=>loadOlderBusinessMessages(chatId));
  bindBusinessMessageActions(list);
  bindBusinessMediaViewer(list);
  list.querySelectorAll("[data-reply-to]").forEach(button=>button.addEventListener("click",()=>{
    const form=document.querySelector("#business-send-form");
    const preview=document.querySelector("#business-reply-preview");
    if(!form||!preview)return;
    form.querySelector('[name=reply_to_message_id]').value=button.dataset.replyTo;
    preview.hidden=false;
    preview.querySelector("span").textContent="Ответ на сообщение #"+button.dataset.replyTo;
    form.querySelector('input[name=content]').focus();
  }));
  if(scrollOptions.scrollToBottom){requestAnimationFrame(()=>{if(list.isConnected)list.scrollTo({top:list.scrollHeight,behavior:'auto'});});}
  if(scrollOptions.preserveScroll){
    list.scrollTop=scrollOptions.scrollTopBefore+(list.scrollHeight-scrollOptions.scrollHeightBefore);
  }else if(scrollOptions.scrollToBottom){
    list.scrollTop=list.scrollHeight;
  }else if(Number.isFinite(scrollOptions.scrollTop)){
    list.scrollTop=scrollOptions.scrollTop;
  }
}

async function openBusinessChat(id) {
  if(state.businessChatPollTimer){clearInterval(state.businessChatPollTimer);state.businessChatPollTimer=null;}
  state.activeBusinessChat = id;
  state.businessMessages=[];
  state.businessMessagesHasMore=false;
  state.businessMessagesLoadingOlder=false;
  state.businessMessagesInitialLoaded=false;
  state.businessMessagesOldestAt=null;
  document.querySelectorAll('[data-business-chat]').forEach(btn => btn.classList.toggle('active', btn.dataset.businessChat === id));
  if (state.businessChatChannel) { await supabase.removeChannel(state.businessChatChannel); state.businessChatChannel = null; }
  const chat = state.businessChats.find(item => item.id === id);
  const box = document.querySelector('#business-chat-window');
  if (!box || !chat) return;
  const name = [chat.first_name,chat.last_name].filter(Boolean).join(' ') || (chat.username ? '@'+chat.username : 'Telegram-пользователь');
  const founderChat = chat.is_owner === true;
  let chatMuted = Boolean(chat.is_muted) && !founderChat;
  const premiumAccess = isPremium();
  const readAt=new Date().toISOString();
  const {error:readError}=await supabase.from('flamexbot_business_chat_settings').upsert({profile_id:state.session.user.id,business_chat_id:id,is_favorite:Boolean(chat.is_favorite),is_pinned:Boolean(chat.is_pinned),last_read_at:readAt},{onConflict:'profile_id,business_chat_id'});
  if(!readError){chat.last_read_at=readAt;chat.unread_count=0;document.querySelector(`[data-business-chat="${id}"] .chat-unread-badge`)?.remove();}
  box.closest('.business-inbox')?.classList.add('chat-open');
  box.innerHTML = `<div class="chat-head"><button type="button" class="chat-back" id="business-chat-back">← Все чаты</button><div class="chat-head-person">${avatar(chat.photo_url,name,'chat-avatar')}<div><b>${esc(name)}</b><small>${founderChat ? 'Защищённый диалог владельца' : 'Управление командами доступно прямо в этой переписке'}${chat.username ? ' · @'+esc(chat.username) : ''}</small></div></div><div class="message-search-tools"><input class="message-search" id="business-message-search" type="search" placeholder="Поиск в загруженных сообщениях…"/><button type="button" class="outline small" id="business-search-all">Вся история</button></div> ${premiumAccess?'<button type="button" class="chat-export-button" id="export-business-chat">↓ Экспорт</button>':''}</div><div class="message-list" id="business-message-list"><div class="empty-state">Загружаю сообщения…</div></div><div class="reply-preview" id="business-reply-preview" hidden><span></span><button type="button" id="cancel-business-reply" aria-label="Отменить ответ">×</button></div><form class="send-form" id="business-send-form" autocomplete="off"><label class="attach-file-button" for="business-media-input" title="Прикрепить файл">＋</label><input id="business-media-input" class="business-media-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,audio/mpeg,audio/mp4,audio/ogg,audio/webm,audio/wav,application/pdf,text/plain,text/csv,application/zip,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/rtf,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx" /><input name="content" placeholder="Сообщение или подпись к файлу…" maxlength="4096" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" aria-autocomplete="none" inputmode="text" enterkeyhint="send"/><input type="hidden" name="reply_to_message_id"/><button class="primary" type="submit">➤</button></form><div class="selected-media" id="selected-business-media" hidden></div><div class="upload-hint">Фото, видео, аудио и документы до 20 МБ · отправка через Telegram Business.</div>`;
  const searchAllButton=box.querySelector('#business-search-all');
  searchAllButton?.addEventListener('click',async()=>{
    const input=box.querySelector('#business-message-search');
    const query=(input?.value||'').trim();
    if(query.length<2){toast('Введи минимум 2 символа для поиска по всей истории.');input?.focus();return;}
    searchAllButton.disabled=true;searchAllButton.textContent='Ищем…';
    try{
      const escapedQuery=query.replace(/[\\%_]/g, char=>'\\'+char);
      const {data:matches,error:searchError}=await supabase.from('flamexbot_business_messages')
        .select('id,telegram_message_id,direction,content,message_type,media_file_id,media_url,reply_to_message_id,created_at,deleted_at,raw')
        .eq('business_chat_id',id).ilike('content','%'+escapedQuery+'%')
        .order('created_at',{ascending:false}).limit(100);
      if(searchError)throw searchError;
      const found=matches||[];const paths=[...new Set(found.map(message=>message.media_url).filter(Boolean))];const mediaMap={};
      if(paths.length){const {data:signed,error:signedError}=await supabase.storage.from('flamex-business-media').createSignedUrls(paths,3600);if(!signedError)for(const item of signed||[])if(item.path&&item.signedUrl)mediaMap[item.path]=item.signedUrl;}
      const list=box.querySelector('#business-message-list');if(!list)return;
      list.innerHTML='<div class="business-search-results"><b>Результаты по всей сохранённой истории: '+found.length+'</b><small>Показаны последние совпадения, максимум 100.</small><button type="button" class="outline small" id="business-search-restore">Вернуться к переписке</button></div>'+(found.length?found.filter(message=>!message.deleted_at).reverse().map(message=>renderBusinessBubble(message,mediaMap[message.media_url]||'')).join(''):'<div class="chat-placeholder"><b>Совпадений не найдено</b><small>Попробуй изменить поисковый запрос.</small></div>');
      list.querySelector('#business-search-restore')?.addEventListener('click',()=>refreshBusinessMessages(id));
      bindBusinessMessageActions(list);
      bindBusinessMediaViewer(list);
      list.querySelectorAll('[data-reply-to]').forEach(button=>button.addEventListener('click',()=>{const form=box.querySelector('#business-send-form');const preview=box.querySelector('#business-reply-preview');if(!form||!preview)return;form.querySelector('[name=reply_to_message_id]').value=button.dataset.replyTo;preview.hidden=false;preview.querySelector('span').textContent='Ответ на сообщение #'+button.dataset.replyTo;form.querySelector('input[name=content]').focus();}));
    }catch(error){toast('Не удалось выполнить поиск: '+(error?.message||'ошибка'));}
    finally{searchAllButton.disabled=false;searchAllButton.textContent='Вся история';}
  });
  const exportButton=box.querySelector('#export-business-chat');
  exportButton?.addEventListener('click',async()=>{
    if(!isPremium()){
      toast('Экспорт переписки доступен в Premium и у основателя.');return;
    }
    exportButton.disabled=true;exportButton.textContent='Готовим экспорт…';
    try{
      const allMessages=[];
      const pageSize=1000;
      for(let offset=0;offset<50000;offset+=pageSize){
        const {data,error}=await supabase.from('flamexbot_business_messages')
          .select('telegram_message_id,direction,content,message_type,created_at,edited_at,deleted_at,reply_to_message_id,media_url')
          .eq('business_chat_id',id)
          .order('created_at',{ascending:true})
          .order('telegram_message_id',{ascending:true})
          .range(offset,offset+pageSize-1);
        if(error)throw error;
        allMessages.push(...(data||[]));
        if(!data||data.length<pageSize)break;
      }
      if(!allMessages.length){toast('В этой переписке пока нет сохранённых сообщений.');return;}
      const exportData={
        format:'FLAMEXBOT chat export v1',
        exported_at:new Date().toISOString(),
        chat:{id,username:chat.username||null,name,telegram_chat_id:chat.telegram_chat_id},
        messages:allMessages
      };
      const blob=new Blob([JSON.stringify(exportData,null,2)],{type:'application/json;charset=utf-8'});
      const url=URL.createObjectURL(blob);
      const link=document.createElement('a');
      link.href=url;link.download='flamexbot-chat-'+String(id).slice(0,8)+'.json';
      document.body.appendChild(link);link.click();link.remove();
      URL.revokeObjectURL(url);
      toast('Экспортировано сообщений: '+allMessages.length);
    }catch(error){
      toast('Не удалось экспортировать переписку: '+(error?.message||'ошибка'));
    }finally{
      exportButton.disabled=false;exportButton.textContent='↓ Экспорт';
    }
  });
  box.querySelector('#business-chat-back')?.addEventListener('click', () => {
    state.activeBusinessChat = null;
    if(state.businessChatPollTimer){clearInterval(state.businessChatPollTimer);state.businessChatPollTimer=null;}
    box.closest('.business-inbox')?.classList.remove('chat-open');
    box.innerHTML = '<div class="chat-placeholder"><span>✈</span><b>Твои переписки</b><small>Выбери чат слева.</small></div>';
    document.querySelectorAll('[data-business-chat]').forEach(btn => btn.classList.remove('active'));
  });
  await refreshBusinessMessages(id);
  state.businessChatPollTimer=setInterval(()=>{if(state.activeBusinessChat===id&&!document.hidden)refreshBusinessMessages(id);},6000);
  document.querySelector('#business-message-search')?.addEventListener('input',()=>scheduleBusinessMessagesRefresh(id,160));
  state.businessChatChannel = supabase.channel(`business-chat-${id}`)
    .on('postgres_changes',{event:'*',schema:'public',table:'flamexbot_business_messages',filter:`business_chat_id=eq.${id}`},() => scheduleBusinessMessagesRefresh(id,180))
    .subscribe(status => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') toast('Связь с обновлением переписки прервалась');
    });
  const sendForm=document.querySelector('#business-send-form');
  const mediaInput=document.querySelector('#business-media-input');
  const selectedMedia=document.querySelector('#selected-business-media');
  let selectedPreviewUrl=null;
  const clearSelectedMedia=()=>{
    if(selectedPreviewUrl){URL.revokeObjectURL(selectedPreviewUrl);selectedPreviewUrl=null;}
    mediaInput.value='';
    selectedMedia.hidden=true;selectedMedia.innerHTML='';
  };
  const cancelReply=document.querySelector('#cancel-business-reply');
  cancelReply?.addEventListener('click',()=>{
    sendForm.querySelector('[name=reply_to_message_id]').value='';
    document.querySelector('#business-reply-preview').hidden=true;
  });
  mediaInput?.addEventListener('change',()=>{
    if(selectedPreviewUrl){URL.revokeObjectURL(selectedPreviewUrl);selectedPreviewUrl=null;}
    const file=mediaInput.files?.[0];
    if(!file){selectedMedia.hidden=true;selectedMedia.innerHTML='';return;}
    const size=(file.size/1024/1024).toFixed(1)+' МБ';
    let preview='';
    if(file.type.startsWith('image/')){selectedPreviewUrl=URL.createObjectURL(file);preview='<img class="selected-media-thumb" src="'+selectedPreviewUrl+'" alt="Предпросмотр"/>';}
    else if(file.type.startsWith('video/')){selectedPreviewUrl=URL.createObjectURL(file);preview='<video class="selected-media-thumb" muted playsinline src="'+selectedPreviewUrl+'"></video>';}
    else preview='<span class="selected-media-icon">📎</span>';
    selectedMedia.innerHTML=preview+'<span class="selected-media-name"><b>'+esc(file.name)+'</b><small>'+size+'</small></span><button type="button" data-clear-media aria-label="Убрать вложение">×</button>';
    selectedMedia.hidden=false;
    selectedMedia.querySelector('[data-clear-media]')?.addEventListener('click',clearSelectedMedia);
  });
  sendForm.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type=submit]');
    const input = form.querySelector('input[name=content]');
    const text = input.value.trim();
    const file=mediaInput.files?.[0]||null;
    if (!text && !file) return;
    if(file && file.size>20*1024*1024){toast('Максимальный размер файла — 20 МБ');return;}
    button.disabled = true;
    let storagePath=null;
    let mediaType=null;
    if(file){
      const extension=(file.name.split('.').pop()||'').toLowerCase();
      const mimeByExtension={
        jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',
        mp4:'video/mp4',mp3:'audio/mpeg',m4a:'audio/mp4',ogg:'audio/ogg',opus:'audio/ogg',wav:'audio/wav',
        pdf:'application/pdf',txt:'text/plain',csv:'text/csv',zip:'application/zip',
        doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        xls:'application/vnd.ms-excel',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        ppt:'application/vnd.ms-powerpoint',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        rtf:'application/rtf'
      };
      const fileMimeType=file.type&&file.type!=='application/octet-stream'?file.type:(mimeByExtension[extension]||'application/octet-stream');
      mediaType=fileMimeType==='image/gif'?'animation'
        :(['image/jpeg','image/png'].includes(fileMimeType)&&file.size<=10*1024*1024)?'photo'
        :fileMimeType==='video/mp4'?'video'
        :fileMimeType==='audio/ogg'?'voice'
        :['audio/mpeg','audio/mp4'].includes(fileMimeType)?'audio':'document';
      storagePath=state.session.user.id+'/'+id+'/'+crypto.randomUUID()+'-'+file.name.replace(/[^a-zA-Z0-9._-]/g,'_');
      const {error:uploadError}=await supabase.storage.from('flamex-business-media').upload(storagePath,file,{contentType:fileMimeType,upsert:false});
      if(uploadError){button.disabled=false;toast('Не удалось загрузить файл: '+uploadError.message);return;}
    }
    const command=!file&&text.startsWith('.')?text.trim():'';
    if(command){
      const [rawName,...rest]=command.slice(1).split(/\s+/);const name=(rawName||'').toLowerCase();const args=rest.join(' ').trim();
      if(['help','inf'].includes(name)){toast('.mute · .antimute · .autoread · .autotyping · .autovoice · .mutestick · .antimat · .afk причина · .unafk · .time · .copyp · .qr текст.');button.disabled=false;return;}
      const freeCommand=['qr','mute'].includes(name);
      if(!isPremium()&&!freeCommand){toast('Эта команда доступна только в Premium.');button.disabled=false;return;}
      if(name==='mute'){
        const next=!chatMuted;
        
        if(next && !state.businessRights?.can_delete_all_messages){button.disabled=false;toast('Для мута нужно разрешение Telegram Business «Удалять все сообщения».');return;}
        const {data:settingData,error:settingError}=await supabase.functions.invoke('business-chat-send',{body:{action:'set_mute',chat_id:id,enabled:next}});
        button.disabled=false;if(settingError||settingData?.error){toast(settingData?.error||settingError?.message||'Не удалось изменить настройку чата');return;}
        chatMuted=next;chat.is_muted=next;toast(next?'Мут включён':'Мут выключен');form.reset();await refreshBusinessChatList(document.querySelector('#page-content'));return;
      }
      if(['antimute','antimut'].includes(name)){
        const next=!Boolean(chat.antimut_enabled);
        if(args){button.disabled=false;toast('Команда не принимает аргументы: .antimute');return;}
        if(next&&!isPremium()){button.disabled=false;toast('Включение антимута доступно только в Premium.');return;}
        const {data:antiSettingData,error:antiError}=await supabase.functions.invoke('business-chat-send',{body:{action:'set_antimute',chat_id:id,enabled:next,toggle:true,command_mode:true,command_name:name}});
        button.disabled=false;if(antiError||antiSettingData?.error){toast(antiSettingData?.error||antiError?.message||'Не удалось изменить антимут');return;}
        chat.antimut_enabled=Boolean(antiSettingData?.antimut_enabled);toast(chat.antimut_enabled?'Антимут включён: сообщения будут отправляться от имени Business-аккаунта':'Антимут выключен');form.reset();return;
      }
      const preferenceCommands={
        autoread:['autoread','autoread_enabled','Автопрочтение'],
        autotyping:['autotyping','autotyping_enabled','Статус набора'],
        autovoice:['autovoice','autovoice_enabled','Статус записи голосового'],
        mutestick:['mutestick','mutestick_enabled','Фильтр стикеров'],
        antimat:['antimat','antimat_enabled','Антимат']
      };
      if(preferenceCommands[name]){
        const [preference,field,label]=preferenceCommands[name];
        const enabled=!Boolean(chat[field]);
        const {data:prefData,error:prefError}=await supabase.functions.invoke('business-chat-send',{body:{action:'set_preference',chat_id:id,preference,enabled,command_mode:true,command_name:name}});
        button.disabled=false;if(prefError||prefData?.error){toast(prefData?.error||prefError?.message||'Не удалось изменить настройку');return;}
        chat[field]=enabled;form.reset();toast(label+(enabled?' включён':' выключен'));return;
      }
      if(name==='timeprofile'){
        const rawOffset=String(args||'3').trim();
        if(!/^(?:\+?(?:0|[1-9]|1[0-4])|-(?:[1-9]|1[0-2]))$/.test(rawOffset)){button.disabled=false;toast('Формат: .timeprofile +3 или .timeprofile -5 (UTC−12…UTC+14)');return;}
        const offset=Number(rawOffset);
        const {error:tzError}=await supabase.from('flamexbot_user_preferences').upsert({profile_id:state.session.user.id,timezone_offset:offset,updated_at:new Date().toISOString()},{onConflict:'profile_id'});
        button.disabled=false;if(tzError){toast('Не удалось изменить часовой пояс: '+tzError.message);return;}
        state.profile={...state.profile,timezone_offset:offset};toast('Часовой пояс FLAMEXBOT установлен: UTC'+(offset>=0?'+':'')+offset);form.reset();return;
      }
      if(name==='time'){
        const {data:timeData,error:timeError}=await supabase.functions.invoke('business-chat-send',{body:{action:'set_business_time',chat_id:id}});
        button.disabled=false;
        if(timeError||timeData?.error){toast(timeData?.error||timeError?.message||'Не удалось изменить имя Telegram-профиля');return;}
        toast(timeData?.message||'Имя Telegram-профиля обновлено');form.reset();return;
      }
      if(['advertising','copyp','profile','qr','afk','unafk','id','chatid','date','calc','upper','lower','reverse','count','wordcount','choose','roll','bold','dumb','link'].includes(name)){
        if(name==='qr'&&!args){button.disabled=false;toast('Формат: .qr ссылка или текст');return;}
        if(['calc','upper','lower','reverse','count','wordcount','choose','bold','dumb','link'].includes(name)&&!args){button.disabled=false;toast('Добавь аргументы после .'+name);return;}
        const {data:utilityData,error:utilityError}=await supabase.functions.invoke('business-chat-send',{body:{chat_id:id,text,command_mode:true,command_name:name}});
        button.disabled=false;
        if(utilityError||utilityData?.error){toast(utilityData?.error||utilityError?.message||'Не удалось выполнить команду');return;}
        form.reset();
        if(name==='copyp'||name==='profile')toast('Карточка собеседника отправлена');
        else if(name==='advertising')toast('Персональная ссылка отправлена');
        else if(name==='qr')toast('Создаём QR-код…');
        else if(name==='afk')toast(utilityData?.message||'AFK включён только в этом диалоге');
        else if(name==='unafk')toast(utilityData?.message||'AFK выключен в этом диалоге');

        await refreshBusinessMessages(id);return;
      }
      button.disabled=false;toast('Неизвестная команда. Напиши .help');return;
    }
    const replyId=form.querySelector('[name=reply_to_message_id]').value||null;
    const { data, error } = await supabase.functions.invoke('business-chat-send', { body: { chat_id:id,text,storage_path:storagePath,media_type:mediaType,reply_to_message_id:replyId,antimut_mode:Boolean(chat.antimut_enabled) } });
    button.disabled = false;
    if (error || data?.error) {
      if(storagePath) await supabase.storage.from('flamex-business-media').remove([storagePath]);
      toast(data?.error || error.message || 'Не удалось отправить сообщение'); return;
    }
    form.reset();
    clearSelectedMedia();
    document.querySelector('#business-reply-preview').hidden=true;
    await refreshBusinessMessages(id);
    await supabase.rpc('sync_flamexbot_achievements');
  });
}

async function renderBotInbox(host) {
  const {data:allowed,error:accessError}=await supabase.rpc('is_flamexbot_admin');
  if(accessError||allowed!==true||!state.isAdmin){
    host.innerHTML='<div class="page-heading"><h1>Нет доступа</h1><p class="muted">Личные сообщения бота доступны только владельцу и администраторам.</p></div>';
    return;
  }
  host.innerHTML=`<div class="page-heading"><div class="eyebrow">FLAMEXBOT · BOT INBOX</div><h1>Личные сообщения бота</h1><p class="muted">Все обычные личные сообщения, которые пользователи отправляют FLAMEXBOT.</p></div>
    <div class="support-inbox bot-private-inbox"><aside class="support-chat-list"><div class="support-list-head"><b>Диалоги</b><button class="outline small" id="bot-inbox-refresh" type="button">↻</button></div><div class="support-chat-items"><div class="empty-state">Загрузка диалогов…</div></div></aside>
    <section class="support-thread"><div class="support-thread-placeholder"><span>✉</span><b>Выбери личный чат</b><small>Здесь появятся сообщения пользователя и ответы бота.</small></div></section></div>`;
  const list=host.querySelector('.support-chat-items'),thread=host.querySelector('.support-thread');
  const pendingUserId=state.pendingBotInboxUserId;state.pendingBotInboxUserId=null;
  let activeId=null,polling=false;
  const parseMedia=raw=>{try{const value=JSON.parse(raw||'');return value&&value._fx_media===1?value:null;}catch{return null;}};
  const renderMessages=messages=>(messages||[]).map(msg=>{
    const media=parseMedia(msg.content),caption=media?.caption||(!media?msg.content:'');
    const attachment=media?'<div class="support-attachment">📎 '+esc(media.file_name||msg.message_type||'Вложение')+'</div>':'';
    return '<article class="support-message '+(msg.direction==='outgoing'?'outgoing':'incoming')+'">'+(caption?'<p>'+esc(caption)+'</p>':'')+attachment+'<time>'+formatMskDateTime(msg.created_at,{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})+'</time></article>';
  }).join('')||'<div class="empty-state">Сообщений пока нет.</div>';
  const loadList=async()=>{
    const {data,error}=await supabase.functions.invoke('flamexbot-admin-inbox',{body:{action:'inbox_list'}});
    if(error||data?.error){list.innerHTML='<div class="empty-state">Не удалось загрузить личные сообщения: '+esc(data?.error||error?.message||'ошибка')+'</div>';return;}
    const chats=data?.chats||[];
    list.innerHTML=chats.length?chats.map(chat=>{
      const name=[chat.first_name,chat.last_name].filter(Boolean).join(' ')||chat.username||chat.telegram_user_id||'Пользователь';
      return '<button type="button" class="support-chat-choice '+(activeId===chat.id?'selected':'')+'" data-bot-inbox-chat="'+esc(chat.id)+'">'+(chat.photo_url?'<img class="bot-inbox-avatar" src="'+esc(chat.photo_url)+'" alt="">':'<span class="support-avatar">'+esc((name||'U').slice(0,1).toUpperCase())+'</span>')+'<span class="support-chat-copy"><b>'+esc(name)+'</b><small>'+(chat.username?'@'+esc(chat.username)+' · ':'')+esc(chat.last_message_preview||'Новое сообщение')+'</small></span><span class="support-chat-meta">'+(chat.unread_count?'<i>'+Number(chat.unread_count)+'</i>':'')+'<time>'+(chat.last_message_at?formatMskTime(chat.last_message_at):'')+'</time></span></button>';
    }).join(''):'<div class="empty-state">Личных сообщений пока нет. Новые диалоги появятся автоматически, когда пользователь напишет боту.</div>';
    list.querySelectorAll('[data-bot-inbox-chat]').forEach(btn=>btn.addEventListener('click',()=>openChat(btn.dataset.botInboxChat)));
  };
  const openChat=async id=>{
    activeId=id;
    const {data,error}=await supabase.functions.invoke('flamexbot-admin-inbox',{body:{action:'inbox_messages',chat_id:id}});
    if(error||data?.error){thread.innerHTML='<div class="empty-state">Не удалось открыть чат: '+esc(data?.error||error?.message||'ошибка')+'</div>';return;}
    const chat=data.chat||{},name=[chat.first_name,chat.last_name].filter(Boolean).join(' ')||chat.username||chat.telegram_user_id||'Пользователь';
    thread.innerHTML='<div class="support-thread-head"><button class="support-back outline small" id="bot-inbox-back" type="button">← Диалоги</button>'+(chat.photo_url?'<img class="bot-inbox-thread-avatar" src="'+esc(chat.photo_url)+'" alt="">':'')+'<div><b>'+esc(name)+'</b><small>'+(chat.username?'@'+esc(chat.username)+' · ':'')+'ID '+esc(chat.telegram_user_id||'')+'</small></div></div><div class="support-message-list">'+renderMessages(data.messages||[])+'</div><form class="support-reply-form" id="bot-inbox-reply"><textarea name="content" rows="2" maxlength="4096" placeholder="Ответить пользователю от имени FLAMEXBOT…"></textarea><button class="primary" type="submit">Отправить ↗</button></form>';
    thread.classList.add('active');
    thread.querySelector('#bot-inbox-back')?.addEventListener('click',()=>thread.classList.remove('active'));
    const messageList=thread.querySelector('.support-message-list');if(messageList)messageList.scrollTop=messageList.scrollHeight;
    thread.querySelector('#bot-inbox-reply')?.addEventListener('submit',async event=>{
      event.preventDefault();const form=event.currentTarget,input=form.elements.content,content=String(input.value||'').trim(),button=form.querySelector('button[type=submit]');
      if(!content)return;button.disabled=true;button.textContent='Отправляем…';
      const result=await supabase.functions.invoke('flamexbot-admin-inbox',{body:{action:'inbox_send',chat_id:id,content}});
      button.disabled=false;button.textContent='Отправить ↗';
      if(result.error||result.data?.error){toast(result.data?.error||result.error?.message||'Не удалось отправить');return;}
      input.value='';await openChat(id);await loadList();
    });
    await loadList();
  };
  host.querySelector('#bot-inbox-refresh')?.addEventListener('click',loadList);
  await loadList();
  if(pendingUserId){
    const started=await supabase.functions.invoke('flamexbot-admin-inbox',{body:{action:'inbox_start',target_user_id:pendingUserId}});
    if(started.error||started.data?.error){toast(started.data?.error||started.error?.message||'Не удалось открыть диалог');}
    else {await loadList();if(started.data?.chat?.id)await openChat(started.data.chat.id);}
  }
  const timer=setInterval(async()=>{
    if(!host.isConnected||state.page!=='inbox'){clearInterval(timer);return;}
    if(polling||document.hidden)return;
    polling=true;
    try{
      await loadList();
      if(activeId){
        const {data}=await supabase.functions.invoke('flamexbot-admin-inbox',{body:{action:'inbox_messages',chat_id:activeId}});
        const currentChat=data?.chat||{};
        const threadHead=thread.querySelector('.support-thread-head');
        let threadAvatar=threadHead?.querySelector('.bot-inbox-thread-avatar');
        if(currentChat.photo_url){
          if(threadAvatar)threadAvatar.src=currentChat.photo_url;
          else if(threadHead){
            threadAvatar=document.createElement('img');
            threadAvatar.className='bot-inbox-thread-avatar';
            threadAvatar.alt='';
            threadAvatar.src=currentChat.photo_url;
            threadHead.insertBefore(threadAvatar,threadHead.querySelector('div'));
          }
        }else if(threadAvatar)threadAvatar.remove();
        const messageList=thread.querySelector('.support-message-list');
        if(data?.messages&&messageList){
          const near=messageList.scrollHeight-messageList.scrollTop-messageList.clientHeight<90;
          messageList.innerHTML=renderMessages(data.messages);
          if(near)messageList.scrollTop=messageList.scrollHeight;
        }
      }
    }catch(error){console.warn('Bot inbox refresh skipped:',error?.message||error);}
    finally{polling=false;}
  },5000);
}

async function renderAdmin(host) {
  const {data:allowed,error:accessError}=await supabase.rpc('is_flamexbot_admin');
  if(accessError||allowed!==true||!state.isAdmin){
    host.innerHTML='<div class="page-heading"><div class="eyebrow">ACCESS DENIED</div><h1>Нет доступа</h1><p class="muted">Административные инструменты доступны только уполномоченному владельцу.</p></div>';
    return;
  }
  const [all,verified,premium,banned,audit]=await Promise.all([
    supabase.rpc('admin_list_flamexbot_users',{p_limit:1,p_offset:0,p_verified:'all',p_premium:'all',p_banned:'all'}),
    supabase.rpc('admin_list_flamexbot_users',{p_limit:1,p_offset:0,p_verified:'verified',p_premium:'all',p_banned:'all'}),
    supabase.rpc('admin_list_flamexbot_users',{p_limit:1,p_offset:0,p_verified:'all',p_premium:'premium',p_banned:'all'}),
    supabase.rpc('admin_list_flamexbot_users',{p_limit:1,p_offset:0,p_verified:'all',p_premium:'all',p_banned:'banned'}),
    supabase.rpc('admin_list_flamexbot_audit',{p_limit:10})
  ]);
  const count=result=>result.data?.[0]?.total_count||0;
  const actionLabels={
    ban:'Заблокирован аккаунт',unban:'Снята блокировка',verify:'Выдана синяя галочка',
    unverify:'Снята синяя галочка',premium_grant:'Выдан или продлён Premium',
    premium_revoke:'Снят Premium',
    badge_grant:'Выдан значок роли',badge_revoke:'Снят значок роли'
  };
  const auditRows=(audit.data||[]).map(item=>{
    const extra=item.reason||item.badge_code||(item.duration_days!=null?'Срок: '+(item.duration_days===0?'бессрочно':item.duration_days+' дн.'):'');
    const icon=item.action==='ban'?'⛔':item.action==='verify'?'🔵':item.action.includes('premium')?'✦':item.action.includes('badge')?'🏷️':'🛡';
    return `<article class="admin-audit-row">
      <span class="admin-audit-icon">${icon}</span>
      <div class="admin-audit-copy"><b>${esc(actionLabels[item.action]||item.action)}</b><small>${esc(item.target_name||'Пользователь')} · ${esc(item.actor_name||'Администратор')}${extra?' · '+esc(extra):''}</small></div>
      <time>${formatMskDateTime(item.created_at,{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}</time>
    </article>`;
  }).join('');
  host.innerHTML=`<div class="page-heading admin-heading"><div class="eyebrow">FOUNDER CONTROL CENTER</div><h1>Админ-панель <span>⚙</span></h1><p class="muted">Управление участниками, верификацией, подписками и безопасностью проекта.</p></div>
    <section class="admin-welcome-card"><div class="admin-welcome-orb">✦</div><div><span class="admin-live-pill"><i></i> FOUNDER ACCESS</span><h2>Добро пожаловать, владелец</h2><p>Все административные действия проверяются сервером. Значки ролей не дают права доступа к панели — права остаются только у владельца.</p></div><span class="admin-crown">👑</span></section>
    <div class="admin-stat-grid">
      <article class="admin-stat"><span>👥</span><small>ВСЕ УЧАСТНИКИ</small><b>${count(all)}</b><em>Зарегистрировано</em></article>
      <article class="admin-stat"><span>🔵</span><small>ВЕРИФИЦИРОВАНЫ</small><b>${count(verified)}</b><em>С синей галочкой</em></article>
      <article class="admin-stat"><span>✦</span><small>PREMIUM</small><b>${count(premium)}</b><em>Активные подписки</em></article>
      <article class="admin-stat"><span>⛔</span><small>ЗАБЛОКИРОВАНЫ</small><b>${count(banned)}</b><em>Модерация</em></article>
    </div>
    <div class="admin-section-title"><div><div class="eyebrow">CONTROL MODULES</div><h3>Инструменты управления</h3></div><span class="admin-secure">🔐 Защищённый доступ</span></div>
    <div class="admin-module-grid">
      <button class="admin-module" data-go="inbox"><span class="admin-module-icon users">✉</span><b>Личные сообщения бота</b><small>Все личные сообщения, которые пользователи отправляют FLAMEXBOT</small><i>Открыть →</i></button>

      <button class="admin-module" data-go="users"><span class="admin-module-icon users">👥</span><b>Все пользователи</b><small>Поиск, сортировка, фильтры и карточки участников</small><i>Открыть →</i></button>
      <button class="admin-module" data-admin-filter="verified"><span class="admin-module-icon verify">🔵</span><b>Верификация</b><small>Синие галочки и официальные значки ролей</small><i>Управлять →</i></button>
      <button class="admin-module" data-admin-filter="premium"><span class="admin-module-icon premium">✦</span><b>Premium</b><small>Выдача, продление и снятие подписки</small><i>Управлять →</i></button>
      <button class="admin-module" data-admin-filter="banned"><span class="admin-module-icon moderation">🛡</span><b>Модерация</b><small>Блокировка аккаунтов и снятие ограничений</small><i>Управлять →</i></button>
      <button class="admin-module" data-go="wallet"><span class="admin-module-icon premium">🪙</span><b>Управление балансом</b><small>Начисление и списание монет, история операций</small><i>Открыть →</i></button>
      <button class="admin-module" data-go="banners"><span class="admin-module-icon verify">🖼️</span><b>Баннеры бота</b><small>Изображения для /start и инструкции</small><i>Настроить →</i></button>
      <button class="admin-module" data-go="wheel_admin"><span class="admin-module-icon premium">🎡</span><b>Колесо фортуны</b><small>Статистика прокруток, монеты, награды и история выигрышей</small><i>Управлять →</i></button><button class="admin-module" data-go="payments_admin"><span class="admin-module-icon premium">💳</span><b>Журнал платежей</b><small>Premium, защита команд, колесо, Stars и возвраты в одном месте</small><i>Открыть →</i></button>${isFounderProfile()?'<button class="admin-module" data-go="channel_admin"><span class="admin-module-icon verify">📣</span><b>Публикации канала</b><small>Посты, праздничные шаблоны и расписание</small><i>Управлять →</i></button><button class="admin-module" data-go="promo_admin"><span class="admin-module-icon premium">🎟️</span><b>Промокоды сезона</b><small>Создание кодов, XP и лимиты активаций</small><i>Управлять →</i></button><button class="admin-module" data-go="season_admin"><span class="admin-module-icon premium">🎟️</span><b>Редактор сезонов</b><small>Название, даты, стоимость Pro Pass и 60 наград</small><i>Настроить →</i></button><button class="admin-module" data-go="season_events_admin"><span class="admin-module-icon verify">🎯</span><b>Сезонные события</b><small>Создание испытаний, сроки и награды XP</small><i>Управлять →</i></button>':''}
    </div>
    <section class="admin-security-card"><div><span>🧬</span><div><b>Защита владельца активна</b><small>Аккаунт владельца защищён от блокировки, снятия Premium, синей галочки и значков ролей. Значки администратора и разработчика не выдают доступ к панели.</small></div></div><span class="business-status is-connected">SECURE</span></section>
    <section class="admin-owner-settings">
      <div class="section-heading"><div><div class="eyebrow">FOUNDER SETTINGS</div><h3>Моя приватность и защита</h3></div><span class="admin-secure">Только владелец</span></div>
      <p class="muted">Настройки применяются к публичному отображению твоего профиля и защите от команд других Business-аккаунтов.</p>
      <div class="admin-owner-settings-grid">
        <label class="admin-owner-setting"><span><b>Скрыть подписку</b><small>Premium не показывается в публичных элементах профиля</small></span><input type="checkbox" data-founder-setting="hide_subscription" ${state.profile?.show_subscription===false?'checked':''}></label>
        <label class="admin-owner-setting"><span><b>Скрыть роль</b><small>Скрыть значок роли рядом с профилем</small></span><input type="checkbox" data-founder-setting="hide_role" ${state.profile?.show_role===false?'checked':''}></label>
        <label class="admin-owner-setting"><span><b>Скрыть все бейджи</b><small>Скрыть значки профиля, включая Premium и роль</small></span><input type="checkbox" data-founder-setting="hide_badges" ${state.profile?.show_badges===false?'checked':''}></label>
        <label class="admin-owner-setting"><span><b>Скрыть активность</b><small>Не показывать публичную статистику активности</small></span><input type="checkbox" data-founder-setting="hide_activity" ${state.profile?.show_activity===false?'checked':''}></label>
        <label class="admin-owner-setting"><span><b>Отключить защиту от команд</b><small>Разрешить другим пользователям применять к тебе команды FLAMEXBOT</small></span><input type="checkbox" data-founder-setting="disable_command_protection" ${state.profile?.command_protection_disabled===true?'checked':''}></label>
      </div>
      <small class="admin-owner-settings-note">Отключение защиты не отключает защиту аккаунта от блокировки и не меняет права администратора.</small>
    </section>
    <section class="admin-audit-panel"><div class="section-heading"><div><div class="eyebrow">SECURITY HISTORY</div><h3>Журнал действий</h3></div><span class="admin-secure">Последние 10 событий</span></div>
      <div class="admin-audit-list">${auditRows||'<div class="empty-state">Административных действий пока нет. Здесь появится история блокировок, галочек и Premium.</div>'}</div>
      ${audit.error?'<p class="business-warning">Не удалось загрузить журнал действий: '+esc(audit.error.message)+'</p>':''}
    </section>
    ${all.error||verified.error||premium.error||banned.error?'<p class="business-warning">Не удалось загрузить часть административной статистики.</p>':''}`;
  if(isFounderProfile(state.profile)){
    host.querySelectorAll('[data-founder-setting]').forEach(input=>input.addEventListener('change',async()=>{
      const key=input.dataset.founderSetting,checked=input.checked;
      const column=key==='hide_subscription'?'show_subscription':key==='hide_role'?'show_role':key==='hide_badges'?'show_badges':key==='hide_activity'?'show_activity':'command_protection_disabled';
      const value=key==='disable_command_protection'?checked:!checked;
      input.disabled=true;
      const {error}=await supabase.from('profiles').update({[column]:value}).eq('id',state.session.user.id);
      input.disabled=false;
      if(error){input.checked=!checked;toast('Не удалось сохранить настройку: '+error.message);return;}
      state.profile={...state.profile,[column]:value};
      updateHeaderProfile();
      toast('Настройка приватности сохранена');
    }));
  }
  host.querySelectorAll('[data-admin-filter]').forEach(btn=>btn.addEventListener('click',()=>{
    const filter=btn.dataset.adminFilter;
    state.userFilters={...state.userFilters,verified:filter==='verified'?'verified':'all',premium:filter==='premium'?'premium':'all',banned:filter==='banned'?'banned':'all',offset:0};
    navigateTo('users');
  }));
}

async function renderChannelAdmin(host) {
  const {data:owner,error:ownerError}=await supabase.rpc('flamexbot_is_current_user_owner');
  if(ownerError||owner!==true||!isFounderProfile(state.profile)){
    host.innerHTML='<div class="page-heading"><div class="eyebrow">OWNER ONLY</div><h1>Нет доступа</h1><p class="muted">Публикациями официального канала управляет только владелец FLAMEXBOT.</p></div>';
    return;
  }
  const {data:posts,error}=await supabase.rpc('admin_list_flamexbot_channel_publications');
  const templates=[
    {name:'Новый год',text:'🎆 С Новым годом!\n\nКоманда FLAMEXBOT поздравляет вас с праздником. Спасибо, что остаетесь с нами. В новом году — больше полезных функций, улучшений и новых возможностей!\n\nС теплом, FLAMEXBOT ✦'},
    {name:'23 февраля',text:'С праздником!\n\nЖелаем уверенности, сил и успехов во всех начинаниях. Спасибо, что вы с FLAMEXBOT! ✦'},
    {name:'8 марта',text:'🌷 С 8 Марта!\n\nПусть каждый день приносит радость, вдохновение и новые поводы для улыбки. Команда FLAMEXBOT поздравляет вас с праздником!'},
    {name:'9 мая',text:'Сегодня мы вспоминаем подвиг и мужество людей, подаривших нам мир. Сохраняем память и благодарность. С Днём Победы!'},
    {name:'День знаний',text:'📚 С Днём знаний!\n\nЖелаем интересных открытий, настойчивости и отличных результатов в новом учебном году!'},
    {name:'Хэллоуин',text:'🎃 С Хэллоуином!\n\nПусть этот вечер будет атмосферным, весёлым и полным приятных сюрпризов. FLAMEXBOT на связи!'}
  ];
  const statusLabels={queued:'В очереди',scheduled:'Запланирован',publishing:'Публикуется',published:'Опубликован',failed:'Ошибка',cancelled:'Отменён'};
  host.innerHTML=`<div class="page-heading"><div class="eyebrow">FLAMEXBOT · CHANNEL CONTROL</div><h1>Публикации канала 📣</h1><p class="muted">Создание и расписание публикаций в официальном канале @flamexbot1. Перед отправкой сервер проверяет права бота.</p></div>
    <section class="business-card channel-composer">
      <div class="section-heading"><div><div class="eyebrow">NEW PUBLICATION</div><h3>Подготовить пост</h3></div><span class="business-status">OWNER ONLY</span></div>
      <div class="channel-template-list"><span class="muted">Праздничные шаблоны:</span>${templates.map((item,index)=>`<button type="button" class="channel-template" data-template="${index}">${esc(item.name)}</button>`).join('')}</div>
      <form id="channel-post-form">
        <label>Тип публикации<select name="post_type"><option value="manual">Обычная публикация</option><option value="holiday">Праздничная публикация</option></select></label>
        <label>Текст сообщения<textarea name="message_text" maxlength="4096" rows="8" placeholder="Напиши текст поста…" required></textarea></label>
        <div class="channel-char-count" id="channel-char-count">0 / 4096</div>
        <label>Дата и время публикации (МСК)<input type="datetime-local" name="scheduled_at"><small>Оставь пустым, чтобы отправить при ближайшем запуске планировщика (до 1 минуты).</small></label>
        <button class="primary" type="submit">Сохранить публикацию</button>
      </form>
      <p class="muted">Канал фиксирован: @flamexbot1. Бот должен быть администратором с правом «Публикация сообщений». Текст отправляется как обычный Telegram-текст без HTML-разметки.</p>
    </section>
    <section class="business-card channel-history-card">
      <div class="section-heading"><div><div class="eyebrow">PUBLICATION QUEUE</div><h3>Расписание и история</h3></div><button type="button" class="outline" id="channel-refresh">Обновить</button></div>
      ${error?'<p class="business-warning">Не удалось загрузить публикации: '+esc(error.message)+'</p>':''}
      <div class="channel-publication-list">${(posts||[]).map(post=>`<article class="channel-publication-row">
        <div class="channel-publication-top"><span class="channel-post-kind">${post.post_type==='holiday'?'ПРАЗДНИК':'ПОСТ'}</span><span class="channel-post-status status-${esc(post.status)}">${esc(statusLabels[post.status]||post.status)}</span></div>
        <p>${esc(post.message_text||'')}</p>
        <small>${post.status==='published'?'Опубликован: '+formatMskDateTime(post.published_at):'Запланирован: '+formatMskDateTime(post.scheduled_at)} · ${esc(post.channel_username||'@flamexbot1')}</small>
        ${post.last_error?'<div class="channel-post-error">'+esc(post.last_error)+'</div>':''}
        ${post.telegram_message_id?'<small>Telegram message ID: '+Number(post.telegram_message_id)+'</small>':''}
        ${['queued','scheduled','failed'].includes(post.status)?'<div class="channel-post-actions">'+(post.status==='failed'?'<button type="button" class="outline" data-channel-retry="'+post.id+'">Повторить после проверки канала</button>':'')+'<button type="button" class="text-button" data-channel-cancel="'+post.id+'">Отменить</button></div>':''}
      </article>`).join('')||'<div class="empty-state">Публикаций пока нет. Создай первый пост или выбери праздничный шаблон.</div>'}</div>
    </section>`;
  const form=host.querySelector('#channel-post-form');
  const messageInput=form?.querySelector('[name="message_text"]');
  const counter=host.querySelector('#channel-char-count');
  messageInput?.addEventListener('input',()=>{counter.textContent=String(messageInput.value.length)+' / 4096';});
  host.querySelectorAll('[data-template]').forEach(button=>button.addEventListener('click',()=>{
    const template=templates[Number(button.dataset.template)];if(!template||!form)return;
    form.querySelector('[name="post_type"]').value='holiday';
    messageInput.value=template.text;messageInput.dispatchEvent(new Event('input'));
    messageInput.focus();
  }));
  form?.addEventListener('submit',async event=>{
    event.preventDefault();
    const message=String(messageInput.value||'').trim();
    if(!message||message.length>4096){toast('Текст должен содержать от 1 до 4096 символов.');return;}
    const rawSchedule=String(new FormData(form).get('scheduled_at')||'').trim();
    let scheduledAt=new Date().toISOString();
    if(rawSchedule){
      const parsed=new Date(rawSchedule+':00+03:00');
      if(!Number.isFinite(parsed.getTime())||parsed.getTime()<Date.now()-60000||parsed.getTime()>Date.now()+365*86400000){toast('Проверь дату и время публикации.');return;}
      scheduledAt=parsed.toISOString();
    }
    const button=form.querySelector('button[type="submit"]');button.disabled=true;button.textContent='Сохраняем…';
    try{
      const {error:saveError}=await supabase.rpc('admin_create_flamexbot_channel_publication',{
        p_post_type:String(new FormData(form).get('post_type')||'manual'),
        p_message_text:message,
        p_scheduled_at:scheduledAt
      });
      if(saveError)throw saveError;
      toast(rawSchedule?'Публикация добавлена в расписание.':'Публикация поставлена в очередь.');
      await renderChannelAdmin(host);
    }catch(error){toast(error?.message||'Не удалось сохранить публикацию.');}
    finally{button.disabled=false;button.textContent='Сохранить публикацию';}
  });
  host.querySelector('#channel-refresh')?.addEventListener('click',()=>renderChannelAdmin(host));
  host.querySelectorAll('[data-channel-cancel]').forEach(button=>button.addEventListener('click',async()=>{
    if(!confirm('Отменить эту публикацию?'))return;
    button.disabled=true;
    const {data,error:cancelError}=await supabase.rpc('admin_cancel_flamexbot_channel_publication',{p_id:button.dataset.channelCancel});
    if(cancelError||data!==true){toast(cancelError?.message||'Публикацию уже нельзя отменить.');button.disabled=false;return;}
    toast('Публикация отменена.');await renderChannelAdmin(host);
  }));
  host.querySelectorAll('[data-channel-retry]').forEach(button=>button.addEventListener('click',async()=>{
    if(!confirm('Проверил канал и права бота? Повторная отправка может создать дубликат, если Telegram принял предыдущий запрос. Продолжить?'))return;
    button.disabled=true;
    const {data,error:retryError}=await supabase.rpc('admin_retry_flamexbot_channel_publication',{p_id:button.dataset.channelRetry});
    if(retryError||data!==true){toast(retryError?.message||'Не удалось повторить публикацию.');button.disabled=false;return;}
    toast('Публикация возвращена в очередь.');await renderChannelAdmin(host);
  }));
}


async function renderPaymentJournal(host){
 const load=async()=>{
  const results=await Promise.all([
   supabase.rpc('admin_get_flamexbot_payment_journal',{p_limit:500}),
   supabase.rpc('admin_list_flamexbot_audit',{p_limit:200})
  ]);
  return results;
 };
 let loaded;
 try{loaded=await load();}
 catch(firstError){
  if(!/failed to fetch|network|load failed/i.test(String(firstError?.message||firstError)))throw firstError;
  await new Promise(resolve=>setTimeout(resolve,700));
  try{loaded=await load();}
  catch(retryError){
   host.innerHTML='<section class="business-card"><h2>💳 Платежи</h2><p class="business-warning">Не удалось связаться с сервером платежей. Проверь подключение и повтори загрузку.</p><button class="primary" id="payment-journal-retry">Повторить загрузку</button><button class="outline" data-go="admin">Назад</button></section>';
   host.querySelector('#payment-journal-retry')?.addEventListener('click',()=>renderPaymentJournal(host));
   return;
  }
 }
 const [{data,error},{data:auditData,error:auditError}]=loaded;
 if(error){
  host.innerHTML='<section class="business-card"><h2>💳 Платежи</h2><p class="business-warning">'+esc(error.message)+'</p><button class="primary" id="payment-journal-retry">Повторить загрузку</button><button class="outline" data-go="admin">Назад</button></section>';
  host.querySelector('#payment-journal-retry')?.addEventListener('click',()=>renderPaymentJournal(host));
  return;
 }
 const stats=data?.stats||{},payments=data?.payments||[];
 const kindLabel={premium:'Premium',command_protection:'Защита команд',wheel:'Колесо фортуны'},statusLabel={paid:'Оплачено',pending:'Ожидает оплаты',refunded:'Возвращено'};
 const premiumCandidates=payments.filter(p=>p.kind==='premium'&&p.charge_id&&p.status==='paid').slice(0,10);
 const premiumChecks=await Promise.all(premiumCandidates.map(async p=>{try{const {data,error}=await supabase.rpc('admin_preview_flamexbot_premium_refund',{p_telegram_payment_charge_id:p.charge_id});return [p.charge_id,error?{eligible:false,reason:'Не удалось проверить возврат'}:data];}catch{return [p.charge_id,{eligible:false,reason:'Проверка временно недоступна'}];}}));
 const premiumEligibility=new Map(premiumChecks);
 const rows=payments.map(p=>{const check=p.kind==='premium'&&p.charge_id?premiumEligibility.get(p.charge_id):null;const eligibility=check?(check.eligible?' · Возврат: период ещё не начался':' · Возврат недоступен: '+(check.reason||'проверка не пройдена')):'';return '<article class="admin-audit-row"><span class="admin-audit-icon">'+(p.kind==='premium'?'✦':p.kind==='wheel'?'🎡':'🛡')+'</span><div class="admin-audit-copy"><b>'+esc(p.username||'Пользователь')+' · '+esc(kindLabel[p.kind]||p.kind)+' · '+esc(p.item||'')+'</b><small>'+esc(statusLabel[p.status]||p.status)+' · '+Number(p.amount||0)+' ⭐ · TG '+esc(p.telegram_user_id||'')+(p.period_days?' · '+Number(p.period_days)+' дн.':'')+(p.refund_reason?' · '+esc(p.refund_reason):'')+esc(eligibility)+'</small></div><time>'+esc(formatMskDateTime(p.updated_at||p.created_at,{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}))+'</time></article>'+(check?.eligible?'<button class="outline small" data-premium-refund="'+esc(p.charge_id)+'">Вернуть '+Number(p.amount||0)+' ⭐ и отменить дни</button>':'');}).join('');
 const actionLabels={premium_grant:'Premium выдан / продлён',premium_revoke:'Premium снят'};
 const changes=(auditData||[]).filter(x=>['premium_grant','premium_revoke'].includes(x.action)).map(x=>'<article class="admin-audit-row"><span class="admin-audit-icon">✦</span><div class="admin-audit-copy"><b>'+esc(actionLabels[x.action])+' · '+esc(x.target_name||'Пользователь')+'</b><small>Администратор: '+esc(x.actor_name||'Основатель')+(x.duration_days!=null?' · '+(x.duration_days===0?'Бессрочно':Number(x.duration_days)+' дн.'):'')+(x.reason?' · '+esc(x.reason):'')+'</small></div><time>'+esc(formatMskDateTime(x.created_at,{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}))+'</time></article>').join('');
 host.innerHTML='<div class="page-heading"><div class="eyebrow">FOUNDER FINANCE</div><h1>💳 Журнал платежей</h1><p class="muted">Оплаты Premium, защиты команд и колеса, а также ручные изменения подписок.</p><div class="business-warning" style="margin:12px 0;padding:12px;border-radius:12px">Возврат Premium доступен только для новых покупок, если оплаченный период ещё не начался и срок подписки не менялся после покупки. Старые платежи и уже начавшиеся периоды возврату через панель не подлежат.</div></div><div class="admin-stats-grid"><article class="admin-stat"><small>ВСЕГО ОПЕРАЦИЙ</small><b>'+Number(stats.total||0)+'</b></article><article class="admin-stat"><small>ОПЛАЧЕНО</small><b>'+Number(stats.paid||0)+'</b></article><article class="admin-stat"><small>ОЖИДАЮТ</small><b>'+Number(stats.pending||0)+'</b></article><article class="admin-stat"><small>ВОЗВРАЩЕНО</small><b>'+Number(stats.refunded||0)+'</b></article><article class="admin-stat"><small>ПОЛУЧЕНО ⭐</small><b>'+Number(stats.stars_paid||0)+'</b></article><article class="admin-stat"><small>ВОЗВРАЩЕНО ⭐</small><b>'+Number(stats.stars_refunded||0)+'</b></article></div><section class="admin-audit-panel"><div class="section-heading"><div><div class="eyebrow">PAYMENT HISTORY</div><h3>Платежи</h3></div><button class="outline small" id="payment-journal-refresh">Обновить</button></div><p class="muted">Проверка возврата выполняется для последних 10 подходящих покупок, чтобы не создавать сотни одновременных запросов.</p><div class="admin-audit-list">'+(rows||'<div class="empty-state">Платежей пока нет.</div>')+'</div></section><section class="admin-audit-panel"><div class="section-heading"><div><div class="eyebrow">SUBSCRIPTION CONTROL</div><h3>Выдача и снятие Premium</h3></div></div><p class="muted">История ручных изменений подписок из карточек пользователей. Управление доступно через «Все пользователи → Управление аккаунтом».</p><div class="admin-audit-list">'+(changes||'<div class="empty-state">'+(auditError?'Не удалось загрузить историю: '+esc(auditError.message):'Ручных изменений Premium пока нет.')+'</div>')+'</div><button class="outline small" data-go="users">Открыть управление пользователями →</button></section><button class="outline" data-go="admin">← Назад в админ-меню</button>';
 host.querySelector('#payment-journal-refresh')?.addEventListener('click',()=>renderPaymentJournal(host));
 host.querySelectorAll('[data-premium-refund]').forEach(button=>button.addEventListener('click',async()=>{
  const chargeId=button.dataset.premiumRefund;
  if(!chargeId||!confirm('Вернуть Stars за эту покупку и отменить начисленные ею дни Premium? Это действие нельзя отменить.'))return;
  button.disabled=true;button.textContent='Выполняю возврат…';
  const {data,error}=await supabase.functions.invoke('admin-premium-refund',{body:{charge_id:chargeId,reason:'Возврат из журнала платежей Основателем'}});
  if(error||data?.error){toast('Ошибка возврата: '+(data?.error||error?.message||'неизвестная ошибка'));button.disabled=false;button.textContent='Повторить возврат';return;}
  toast('Возврат выполнен, дни Premium отменены');
  renderPaymentJournal(host);
 }));
}

async function renderWheelAdmin(host){
  const [{data,error},{data:prizes,error:prizeError},{data:wheelSettings,error:settingsError}]=await Promise.all([supabase.rpc('admin_get_flamexbot_wheel_overview',{p_limit:100}),supabase.rpc('admin_get_flamexbot_wheel_prizes'),supabase.rpc('admin_get_flamexbot_wheel_settings')]);
  if(error||prizeError||settingsError){host.innerHTML='<section class="business-card"><h2>🎡 Колесо фортуны</h2><p class="business-warning">'+esc(error?.message||prizeError?.message||settingsError?.message||'Ошибка загрузки')+'</p><button class="outline" data-go="admin">Назад</button></section>';return;}
  const stats=data?.stats||{},orders=data?.orders||[],prizeRows=prizes||[];
  const totalWeight=prizeRows.filter(p=>p.is_active).reduce((sum,p)=>sum+Number(p.weight||0),0);
  const prizeEditor=prizeRows.map(p=>'<label class="wheel-admin-prize"><span><b>'+esc(p.prize_label)+'</b><small>'+esc(p.prize_code)+'</small></span><input type="number" min="0" max="10000" step="0.1" value="'+Number(p.weight)+'" data-wheel-weight="'+esc(p.prize_code)+'" aria-label="Вес награды"><small class="wheel-admin-percent" data-wheel-percent="'+esc(p.prize_code)+'">'+(totalWeight&&p.is_active?(Number(p.weight)/totalWeight*100).toFixed(2):'0.00')+'%</small><input type="checkbox" data-wheel-active="'+esc(p.prize_code)+'" '+(p.is_active?'checked':'')+' aria-label="Активна"></label>' ).join('');
  const rows=orders.map(o=>'<article class="admin-audit-row"><span class="admin-audit-icon">🎁</span><div class="admin-audit-copy"><b>'+esc(o.username||'Пользователь')+' · '+esc(o.prize_label||'Награда не определена')+'</b><small>'+esc(o.status==='paid'?'Оплачено':o.status==='refunded'?'Возвращено':o.status==='pending'?'Ожидает оплаты':'Статус: '+o.status)+' · '+Number(o.price_stars||0)+' ⭐ · '+esc(o.telegram_user_id||'')+(o.refund_status?' · Возврат: '+esc(o.refund_status):'')+(o.refund_reason?' · '+esc(o.refund_reason):'')+'</small></div><time>'+esc(o.paid_at?formatMskDateTime(o.paid_at,{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):formatMskDateTime(o.created_at,{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}))+'</time>'+'</article>').join('');
  host.innerHTML='<div class="page-heading"><div class="eyebrow">FOUNDER CONTROL</div><h1>🎡 Колесо фортуны</h1><p class="muted">Статистика и последние операции. Награды начисляются сервером после подтверждения платежа.</p></div><div class="admin-stats-grid"><article class="admin-stat"><span>🎯</span><small>ВЫИГРЫШЕЙ</small><b>'+Number(stats.total_spins||0)+'</b></article><article class="admin-stat"><span>⭐</span><small>ОПЛАЧЕННЫХ</small><b>'+Number(stats.paid_spins||0)+'</b></article><article class="admin-stat"><span>🪙</span><small>МОНЕТ ВЫДАНО</small><b>'+Number(stats.coins_awarded||0).toLocaleString('ru-RU')+'</b></article><article class="admin-stat"><span>🎁</span><small>БЕСПЛАТНЫХ</small><b>'+Number(stats.free_spins||0)+'</b></article><article class="admin-stat"><span>💰</span><small>ДОХОД В STARS</small><b>'+Number(stats.stars_revenue||0)+' ⭐</b></article><article class="admin-stat"><span>⌛</span><small>ОЖИДАЮТ ОПЛАТЫ</small><b>'+Number(stats.pending_orders||0)+'</b></article></div><section class="admin-audit-panel"><h3>🎟 Управление бесплатными прокрутками</h3><p class="muted">Начисли или спиши прокрутки по Telegram ID. Пользователь получит уведомление.</p><div class="wheel-admin-actions"><input id="wheel-user-tg" inputmode="numeric" placeholder="Telegram ID пользователя"><input id="wheel-spin-delta" type="number" min="-100" max="100" value="1" placeholder="+1 или -1"><input id="wheel-spin-reason" placeholder="Причина (необязательно)"><button class="primary" id="wheel-spin-adjust">Применить</button></div><small id="wheel-spin-status" class="muted"></small></section><section class="admin-audit-panel"><div class="section-heading"><div><div class="eyebrow">WHEEL ECONOMY</div><h3>Цена и недельный лимит</h3></div><span class="admin-secure">Только Основатель</span></div><div class="wheel-admin-actions"><label>Цена прокрутки, ⭐<input id="wheel-price-setting" type="number" min="1" max="10000" value="'+Number(wheelSettings?.spin_price_stars||5)+'" /></label><label>Бесплатные прокрутки Premium в неделю<input id="wheel-weekly-setting" type="number" min="0" max="100" value="'+Number(wheelSettings?.premium_weekly_spins||0)+'" /></label><button class="primary" id="wheel-settings-save">Сохранить экономику</button></div><small id="wheel-settings-status" class="muted"></small></section><section class="admin-audit-panel"><div class="section-heading"><div><div class="eyebrow">PRIZE SETTINGS</div><h3>Настройка наград</h3></div><span class="admin-secure">Только Основатель</span></div><p class="muted">Вес определяет вероятность относительно суммы весов включённых наград. 0 отключает награду. Для Premium сохраняется бонус к весу 10%.</p><div class="wheel-admin-prizes">"+prizeEditor+"</div><div class="wheel-admin-actions"><button class="primary" id="wheel-prizes-save">Сохранить настройки</button><button class="outline small" id="wheel-prizes-reset">Вернуть стандартные веса</button></div><small class="muted" id="wheel-prizes-status"></small></section><section class="admin-audit-panel"><div class="section-heading"><div><div class="eyebrow">PRIZE DISTRIBUTION</div><h3>Выданные награды</h3></div></div><div class="admin-stats-grid"><article class="admin-stat"><small>PREMIUM 7 ДНЕЙ</small><b>'+Number(stats.premium_7d||0)+'</b></article><article class="admin-stat"><small>PREMIUM 30 ДНЕЙ</small><b>'+Number(stats.premium_30d||0)+'</b></article><article class="admin-stat"><small>PREMIUM 90 ДНЕЙ</small><b>'+Number(stats.premium_90d||0)+'</b></article></div></section><section class="admin-audit-panel"><div class="section-heading"><div><div class="eyebrow">RECENT ACTIVITY</div><h3>Последние 100 операций</h3></div><button class="outline small" id="wheel-admin-refresh">Обновить</button></div><div class="admin-audit-list">'+(rows||'<div class="empty-state">Операций пока нет.</div>')+'</div></section><button class="outline" data-go="admin">← Назад в админ-меню</button>';
  const updatePercents=()=>{const active=[...host.querySelectorAll('[data-wheel-active]')].filter(x=>x.checked);const total=active.reduce((sum,x)=>sum+Number(host.querySelector('[data-wheel-weight="'+x.dataset.wheelActive+'"]')?.value||0),0);host.querySelectorAll('[data-wheel-percent]').forEach(el=>{const code=el.dataset.wheelPercent,weight=Number(host.querySelector('[data-wheel-weight="'+code+'"]')?.value||0),enabled=host.querySelector('[data-wheel-active="'+code+'"]')?.checked;el.textContent=(enabled&&total>0?(weight/total*100).toFixed(2):'0.00')+'%';});};
  host.querySelectorAll('[data-wheel-weight],[data-wheel-active]').forEach(el=>el.addEventListener('input',updatePercents));
  host.querySelector('#wheel-prizes-save')?.addEventListener('click',async()=>{const button=host.querySelector('#wheel-prizes-save'),status=host.querySelector('#wheel-prizes-status');const payload=prizeRows.map(p=>({prize_code:p.prize_code,weight:Number(host.querySelector('[data-wheel-weight="'+p.prize_code+'"]')?.value),is_active:!!host.querySelector('[data-wheel-active="'+p.prize_code+'"]')?.checked}));if(payload.some(p=>!Number.isFinite(p.weight)||p.weight<0||p.weight>10000)){toast('Вес должен быть от 0 до 10000');return;}if(!payload.some(p=>p.is_active&&p.weight>0)){toast('Оставь хотя бы одну активную награду с весом больше нуля');return;}button.disabled=true;button.textContent='Сохраняю…';const {data:saveData,error:saveError}=await supabase.rpc('admin_save_flamexbot_wheel_prizes',{p_prizes:payload});button.disabled=false;button.textContent='Сохранить настройки';if(saveError||saveData?.ok!==true){status.textContent='Не удалось сохранить: '+(saveError?.message||'ошибка');toast('Настройки колеса не сохранены');return;}status.textContent='Сохранено. Обновлён вес '+Number(saveData.updated||0)+' наград.';toast('Настройки колеса сохранены');await renderWheelAdmin(host);});
  host.querySelector('#wheel-prizes-reset')?.addEventListener('click',()=>{const defaults={wheel_spin_1:55,command_protection_5d:25,premium_7d:12,premium_30d:5,premium_90d:3,coins_10:15,coins_50:8,coins_100:5,coins_250:2};Object.entries(defaults).forEach(([code,weight])=>{const input=host.querySelector('[data-wheel-weight="'+code+'"]');if(input)input.value=weight;const active=host.querySelector('[data-wheel-active="'+code+'"]');if(active)active.checked=true;});updatePercents();toast('Стандартные веса восстановлены. Нажми «Сохранить настройки».');});
  host.querySelector('#wheel-settings-save')?.addEventListener('click',async()=>{const price=Number(host.querySelector('#wheel-price-setting').value),weekly=Number(host.querySelector('#wheel-weekly-setting').value),status=host.querySelector('#wheel-settings-status'),button=host.querySelector('#wheel-settings-save');if(!Number.isInteger(price)||price<1||price>10000||!Number.isInteger(weekly)||weekly<0||weekly>100){toast('Проверь цену и недельный лимит');return;}button.disabled=true;const {data:result,error:saveError}=await supabase.rpc('admin_save_flamexbot_wheel_settings',{p_spin_price_stars:price,p_premium_weekly_spins:weekly});button.disabled=false;if(saveError||!result?.ok){status.textContent='Ошибка: '+(saveError?.message||'не сохранено');toast('Настройки не сохранены');return;}status.textContent='Сохранено: '+price+' ⭐ за прокрутку, '+weekly+' бесплатных в неделю.';toast('Экономика колеса обновлена');});
  host.querySelector('#wheel-spin-adjust')?.addEventListener('click',async()=>{
    const tg=host.querySelector('#wheel-user-tg').value.trim(),delta=Number(host.querySelector('#wheel-spin-delta').value),reason=host.querySelector('#wheel-spin-reason').value.trim(),status=host.querySelector('#wheel-spin-status'),button=host.querySelector('#wheel-spin-adjust');
    if(!/^\d{5,20}$/.test(tg)){toast('Введи корректный Telegram ID');return;}
    if(!Number.isInteger(delta)||delta===0||Math.abs(delta)>100){toast('Количество: от 1 до 100 или от -1 до -100');return;}
    button.disabled=true;const {data:result,error:adjustError}=await supabase.rpc('admin_adjust_flamexbot_wheel_spins',{p_telegram_user_id:tg,p_delta:delta,p_reason:reason||'Выдано Основателем'});button.disabled=false;
    if(adjustError||!result?.ok){status.textContent='Ошибка: '+(adjustError?.message||'не удалось изменить');toast('Прокрутки не изменены');return;}
    status.textContent='Готово. Новый баланс: '+result.balance+' бесплатных прокруток.';toast('Баланс прокруток обновлён');
  });
  host.querySelector('#wheel-admin-refresh')?.addEventListener('click',()=>renderWheelAdmin(host));
}

async function renderUsers(host) {
  const {data:allowed,error:accessError}=await supabase.rpc('is_flamexbot_admin');
  if(accessError||allowed!==true||!state.isAdmin){
    host.innerHTML='<div class="page-heading"><h1>Нет доступа</h1><p class="muted">Раздел доступен только владельцу и администраторам FLAMEXBOT.</p></div>';
    return;
  }
  const filters=state.userFilters;
  const {data,error}=await supabase.rpc('admin_list_flamexbot_users',{
    p_search:filters.search||null,p_verified:filters.verified,p_premium:filters.premium,p_banned:filters.banned,p_limit:50,p_offset:filters.offset||0
  });
  const users=data||[];
  let connectionMap=new Map();
  try { connectionMap=await loadBusinessStatuses(supabase,users); }
  catch(connectionError){ console.warn('Admin Business status:',connectionError.message); }
  users.forEach(user=>{user.business_status=connectionMap.get(user.id)||null;user.business_connected=user.business_status?.is_enabled===true;});
  const total=users[0]?.total_count||0;
  host.innerHTML=`<div class="page-heading"><div class="eyebrow">COMMUNITY DIRECTORY</div><h1>Управление пользователями <span>👥</span></h1><p class="muted">Открой карточку участника для управления статусом, Premium и подключением Business.</p></div>
    <section class="users-toolbar-card">
      <form id="users-filter-form" class="users-filter-form">
        <label class="users-search-field"><span>⌕</span><input name="search" value="${esc(filters.search)}" placeholder="Имя, никнейм или Telegram ID"/></label>
        <select name="verified"><option value="all" ${filters.verified==='all'?'selected':''}>Все галочки</option><option value="verified" ${filters.verified==='verified'?'selected':''}>🔵 С галочкой</option><option value="unverified" ${filters.verified==='unverified'?'selected':''}>Без галочки</option></select>
        <select name="premium"><option value="all" ${filters.premium==='all'?'selected':''}>Все тарифы</option><option value="premium" ${filters.premium==='premium'?'selected':''}>✦ Premium</option><option value="free" ${filters.premium==='free'?'selected':''}>Free</option></select>
        <select name="banned"><option value="all" ${filters.banned==='all'?'selected':''}>Все статусы</option><option value="active" ${filters.banned==='active'?'selected':''}>Активные</option><option value="banned" ${filters.banned==='banned'?'selected':''}>Заблокированные</option></select>
        <button class="primary small" type="submit">Применить фильтры</button>
      </form>
      <div class="users-toolbar-foot"><span>Найдено участников: <b>${total}</b></span><span>Сортировка: <b>сначала новые ↓</b></span></div>
    </section>
    <div class="admin-user-list">${users.map(u=>{
      const owner=(u.badge_codes||[]).includes('founder')||(u.badge_codes||[]).includes('developer');
      const targetAdmin=owner||(u.badge_codes||[]).some(code=>['founder','developer','administrator'].includes(code));
      const locked=owner||(targetAdmin&&!isFounderProfile());
      const badges=[...(u.badge_codes||[])];
      if(u.is_premium&&!badges.includes('premium'))badges.push('premium');
      const currentRole=badges.find(code=>code!=='premium'&&code!=='verified')||'';
      const display=u.display_name||u.username||'Пользователь';
      return `<article class="admin-user-card" data-user-card="${u.id}">
        <div class="admin-user-main"><div class="admin-user-avatar">${avatar(u.avatar_url||u.telegram_photo_url,display,'avatar-lg')}</div><div class="admin-user-identity"><div class="admin-user-name"><b>${esc(display)}${verifiedMarkMarkup(Boolean(u.is_verified)||owner)}</b>${badgeMarkup(badges,false,false)}</div><small>${u.telegram_username?'@'+esc(u.telegram_username):'Telegram не привязан'} · ${u.telegram_id?'ID '+esc(u.telegram_id):'Web-аккаунт'}</small><small>В FLAMEXBOT с ${formatMskDate(u.created_at)}</small></div><div class="admin-user-flags">${u.is_banned?'<span class="user-flag banned">⛔ Заблокирован</span>':u.business_connected?'<span class="user-flag active" title="Обновлено: '+(u.business_status?.updated_at?formatMskDateTime(u.business_status.updated_at):'—')+'">● Business подключён</span>':(u.business_status?'<span class="user-flag banned" title="Подключение отключено в Telegram">⊘ Business отключён</span>':'<span class="user-flag free">○ Business не подключён</span>')}${u.is_premium?'<span class="user-flag premium">✦ Premium</span>':'<span class="user-flag free">Free</span>'}</div></div>
        <div class="admin-user-actions">
          <button class="admin-action" data-admin-open="${u.id}">Открыть управление →</button><button class="admin-action" data-admin-message="${u.id}" ${u.telegram_id?"":"disabled title=\"Telegram не привязан\""}>✉ Написать</button>
          <button class="admin-action ${u.is_verified?'verified':''}" data-user-action="${u.is_verified?'unverify':'verify'}" data-user-id="${u.id}" ${locked?'disabled':''}>${u.is_verified?'🔵 Снять галочку':'🔵 Выдать галочку'}</button>
          <button class="admin-action ${u.is_banned?'safe':''}" data-user-action="${u.is_banned?'unban':'ban'}" data-user-id="${u.id}" ${locked?'disabled':''}>${u.is_banned?'♻ Разблокировать':'⛔ Заблокировать'}</button>
          <button class="admin-action premium" data-user-action="premium_grant" data-user-id="${u.id}" ${locked?'disabled':''}>✦ ${u.is_premium?'Продлить Premium':'Выдать Premium'}</button>
          <button class="admin-action" data-user-action="premium_revoke" data-user-id="${u.id}" ${!u.is_premium||locked?'disabled':''}>Снять Premium</button>
        </div>
        
      </article>`;
    }).join('')||'<div class="empty-state">По заданным фильтрам никого не найдено.</div>'}</div>
    <div class="users-pagination"><button class="outline small" id="users-prev" ${(filters.offset||0)<=0?'disabled':''}>← Назад</button><span>Страница ${Math.floor((filters.offset||0)/50)+1} из ${Math.max(1,Math.ceil(total/50))}</span><button class="outline small" id="users-next" ${(filters.offset||0)+50>=total?'disabled':''}>Дальше →</button></div>
    ${error?'<p class="business-warning">Не удалось загрузить пользователей: '+esc(error.message)+'</p>':''}`;
  host.querySelectorAll('[data-admin-open]').forEach(btn=>btn.addEventListener('click',()=>{state.selectedAdminUserId=btn.dataset.adminOpen;navigateTo('admin_user');}));
  host.querySelectorAll('[data-admin-message]').forEach(btn=>btn.addEventListener('click',()=>{state.pendingBotInboxUserId=btn.dataset.adminMessage;navigateTo('inbox');}));
  host.querySelector('#users-prev')?.addEventListener('click',()=>{state.userFilters.offset=Math.max(0,(filters.offset||0)-50);renderUsers(host);});
  host.querySelector('#users-next')?.addEventListener('click',()=>{state.userFilters.offset=(filters.offset||0)+50;renderUsers(host);});
  host.querySelector('#users-filter-form')?.addEventListener('submit',event=>{
    event.preventDefault();const fd=new FormData(event.currentTarget);
    state.userFilters={search:String(fd.get('search')||'').trim(),verified:String(fd.get('verified')||'all'),premium:String(fd.get('premium')||'all'),banned:String(fd.get('banned')||'all'),offset:0};
    renderUsers(host);
  });
  host.querySelectorAll('[data-user-action]').forEach(btn=>btn.addEventListener('click',async()=>{
    const action=btn.dataset.userAction,userId=btn.dataset.userId;
    const card=btn.closest('[data-user-card]');
    let reason=null,days=30,badgeCode=null;
    if(action==='ban'){reason=prompt('Причина блокировки (будет сохранена в карточке пользователя):','Нарушение правил сообщества');if(reason===null)return;}
    if(action==='premium_grant'){const label='Premium';const raw=prompt('На сколько дней выдать или продлить '+label+'? Введи 0 для бессрочной подписки.','30');if(raw===null)return;days=Number(raw);if(!Number.isInteger(days)||days<0||days>3650){toast('Укажи число от 0 до 3650');return;}reason=prompt('Комментарий к выдаче '+label+' (будет виден в уведомлении):','Подарок от администрации');if(reason===null)return;reason=reason.trim()||'Выдано администрацией FLAMEXBOT';}
    if(['unban','premium_revoke','unverify'].includes(action)&&!confirm('Подтвердить это действие?'))return;
    btn.disabled=true;
    const {data, error:actionError}=await supabase.rpc('admin_manage_flamexbot_user',{
      p_user_id:userId,p_action:action,p_badge_code:badgeCode,p_reason:reason,p_days:days
    });
    if(actionError){toast('Не удалось выполнить действие: '+actionError.message);btn.disabled=false;return;}
    toast(({ban:'Пользователь заблокирован',unban:'Блокировка снята',verify:'Синяя галочка выдана',unverify:'Галочка снята',premium_grant:'Premium выдан или продлён',premium_revoke:'Premium отключён'})[action]||'Изменения сохранены');
    await notifyTelegramAboutAdminAction(userId,action,badgeCode,data?.audit_id);
    await renderUsers(host);
  }));
}

async function renderAdminUser(host) {
  if(!state.selectedAdminUserId){host.innerHTML='<div class="empty-state">Сначала выбери пользователя в списке.</div><button class="outline" data-go="users">К списку пользователей</button>';return;}
  const {data,error}=await supabase.rpc('admin_get_flamexbot_user',{p_user_id:state.selectedAdminUserId});
  const u=data?.[0];
  if(error||!u){host.innerHTML=`<div class="page-heading"><h1>Не удалось открыть карточку</h1><p class="muted">${esc(error?.message||'Пользователь не найден')}</p></div><button class="outline" data-go="users">← К пользователям</button>`;return;}
  const owner=(u.badge_codes||[]).includes('founder')||(u.badge_codes||[]).includes('developer');
  const badges=u.badge_codes||[];
  const targetAdmin=owner||badges.some(code=>['founder','developer','administrator'].includes(code));
  const locked=owner||(targetAdmin&&!isFounderProfile());
  const premiumUntil=u.is_premium?(u.premium_expires_at?formatMskDate(u.premium_expires_at):'Бессрочно'):'Не активен';
  host.innerHTML=`<div class="page-heading"><button class="text-button" data-go="users">← Все пользователи</button><div class="eyebrow">ADMIN USER CONTROL</div><h1>Управление аккаунтом</h1><p class="muted">Все изменения проходят серверную проверку и попадают в журнал администрации.</p></div>
    <section class="admin-user-detail-card"><div class="admin-user-detail-top">${avatar(u.avatar_url||u.telegram_photo_url,u.display_name||u.username,'avatar-xl')}<div><h2>${esc(u.display_name||u.username||'Пользователь')}${verifiedMarkMarkup(Boolean(u.is_verified)||owner)}</h2><p>@${esc(u.telegram_username||u.username||'не задан')} · ${u.telegram_id?'Telegram ID '+esc(u.telegram_id):'Telegram не привязан'}</p><div class="profile-badge-row">${badgeMarkup(badges,false,false)} ${u.is_premium?badgeMarkup(['premium'],false,false):''}</div></div></div>
      <div class="admin-detail-status"><span class="user-flag ${u.is_banned?'banned':'active'}">${u.is_banned?'⛔ Заблокирован':'● Активен'}</span><span class="user-flag ${u.is_premium?'premium':'free'}">${badges.includes('founder')?'👑 Основатель':u.is_premium?'✦ Premium':'Free'}</span><span class="user-flag">${u.is_verified?'🔵 Подтверждён':'Без галочки'}</span></div>
      <div class="admin-detail-metrics"><div><small>СООБЩЕНИЯ</small><b>${u.total_messages||0}</b></div><div><small>ДРУЗЬЯ</small><b>${u.friends_count||0}</b></div><div><small>ЛУЧШАЯ СЕРИЯ</small><b>${u.best_streak||0} дн.</b></div><div><small>ДОСТИЖЕНИЯ</small><b>${u.achievements_count||0}</b></div><div><small>ОПЫТ</small><b>${u.xp||0} XP</b></div><div><small>PREMIUM ДО</small><b>${premiumUntil}</b></div></div>
      <div class="admin-detail-actions"><h3>Действия с аккаунтом</h3><div class="admin-detail-action-grid">
        <button class="admin-action" data-admin-detail-action="${u.is_verified?'unverify':'verify'}" ${locked?'disabled':''}>${u.is_verified?'🔵 Снять подтверждение':'🔵 Подтвердить аккаунт'}</button>
        <button class="admin-action ${u.is_banned?'safe':''}" data-admin-detail-action="${u.is_banned?'unban':'ban'}" ${locked?'disabled':''}>${u.is_banned?'♻ Разблокировать':'⛔ Заблокировать'}</button>
        <button class="admin-action premium" data-admin-detail-action="premium_grant" ${locked?'disabled':''}>✦ ${u.is_premium?'Продлить Premium':'Выдать Premium'}</button>
        <button class="admin-action" data-admin-detail-action="premium_revoke" ${!u.is_premium||locked?'disabled':''}>Снять Premium</button>
      </div>
      
      ${locked&&!owner?'<p class="business-warning">Управлять аккаунтом другого администратора может только владелец FLAMEXBOT.</p>':''}
      ${u.is_banned&&u.ban_reason?'<p class="business-warning">Причина блокировки: '+esc(u.ban_reason)+'</p>':''}
    </div></section>`;
  host.querySelectorAll('[data-admin-detail-action]').forEach(btn=>btn.addEventListener('click',async()=>{
    const action=btn.dataset.adminDetailAction;
    let reason=null,days=30,badgeCode=null;
    if(action==='ban'){reason=prompt('Причина блокировки:','Нарушение правил сообщества');if(reason===null)return;}
    if(action==='premium_grant'){const label='Premium';const raw=prompt('На сколько дней выдать или продлить '+label+'? 0 — бессрочно.','30');if(raw===null)return;days=Number(raw);if(!Number.isInteger(days)||days<0||days>3650){toast('Укажи число от 0 до 3650');return;}reason=prompt('Комментарий к выдаче (необязательно):','')||null;}
    if(['ban','unban','unverify','premium_revoke'].includes(action)&&!confirm('Подтвердить действие?'))return;
    btn.disabled=true;
    const {error:actionError}=await supabase.rpc('admin_manage_flamexbot_user',{p_user_id:u.id,p_action:action,p_badge_code:badgeCode,p_reason:reason,p_days:days});
    if(actionError){toast('Не удалось выполнить действие: '+actionError.message);btn.disabled=false;return;}
    toast(({ban:'Аккаунт заблокирован',unban:'Блокировка снята',verify:'Аккаунт подтверждён',unverify:'Подтверждение снято',premium_grant:'Premium выдан или продлён',premium_revoke:'Premium отключён'})[action]||'Готово');
    await notifyTelegramAboutAdminAction(u.id,action,badgeCode);
    await renderAdminUser(host);
  }));
}



let activeFortuneWheel = null;
async function animateFortuneWheel(prize) {
 const result = typeof prize === 'string' ? { prize_type: prize } : (prize || {});
 const index = findSector(activeFortuneWheel?.sectors || [], result);
 if (index < 0) { activeFortuneWheel?.stopWaiting(); console.warn('No visual sector for won prize:', result); return false; }
 await activeFortuneWheel.spinTo(index);
 confetti(document.querySelector('#wheel-host'));
 return true;
}

async function renderTariffs(host, initialTab='premium') {
 const premium=isPremium();
 const weeklySpins=premium?2:0;
 const rareLuck=premium?10:0;
 const [{data:wheelOddsConfig,error:wheelOddsError},{data:wheelPublicSettings}]=await Promise.all([supabase.rpc('get_flamexbot_wheel_odds'),supabase.rpc('get_flamexbot_wheel_public_settings')]);
 const wheelPriceStars=Number(wheelPublicSettings?.spin_price_stars||5);
 const wheelWeeklySpins=Number(wheelPublicSettings?.premium_weekly_spins||0);
 const wheelOddsRows=wheelOddsConfig||[];
 const wheelOddsTotal=wheelOddsRows.filter(p=>p.is_active).reduce((sum,p)=>sum+Number(p.weight||0),0);
 const wheelOddsHtml=wheelOddsError?'<span>Не удалось загрузить актуальные шансы.</span>':wheelOddsTotal>0?wheelOddsRows.map(p=>'<span>'+((p.is_active&&Number(p.weight)>0?Number(p.weight)/wheelOddsTotal*100:0)).toLocaleString('ru-RU',{maximumFractionDigits:2})+'% · '+esc(p.prize_label)+'</span>').join(''):'<span>Награды временно недоступны.</span>';
 const {data:trialRecord,error:trialRecordError}=await supabase.from('flamexbot_trials').select('expires_at').eq('user_id',state.session.user.id).maybeSingle();
 const [{data:subscriptionPayments,error:subscriptionPaymentError},{data:addonPayments,error:addonPaymentError}]=await Promise.all([
   supabase.from('flamexbot_star_payments')
     .select('created_at,plan,total_amount,currency,period_days')
     .eq('user_id',state.session.user.id)
     .order('created_at',{ascending:false})
     .limit(10),
   supabase.from('flamexbot_addon_star_payments')
     .select('addon_code,total_amount,currency,period_days,paid_at')
     .eq('user_id',state.session.user.id)
     .eq('status','paid')
     .not('paid_at','is',null)
     .order('paid_at',{ascending:false})
     .limit(10)
 ]);
 const paymentHistory=[
   ...(subscriptionPayments||[]).map(payment=>({...payment,kind:'subscription',history_at:payment.created_at})),
   ...(addonPayments||[]).map(payment=>({...payment,kind:'addon',history_at:payment.paid_at}))
 ].sort((a,b)=>new Date(b.history_at).getTime()-new Date(a.history_at).getTime()).slice(0,10);
 const paymentHistoryError=subscriptionPaymentError||addonPaymentError;
 const trialUsed=Boolean(trialRecord);
 const lifetime=premium&&!state.subscription?.expires_at;
 const expires=state.subscription?.expires_at?formatMskDate(state.subscription.expires_at):'Без срока';
 const buyLabel=premium?'↻ Продлить Premium за 100 ⭐':'⭐ Оплатить 100 Stars';
 const protectionExpires=state.profile?.command_protection_expires_at||null;
 const protectionActive=Boolean(protectionExpires&&new Date(protectionExpires).getTime()>Date.now());
 const protectionFounder=isFounderProfile(state.profile);
 const protectionLabel=protectionActive?'Продлить защиту ещё на 5 дней · 15 ⭐':'Купить защиту за 15 ⭐';
 host.innerHTML=`<div class="page-heading"><div class="eyebrow">FLAMEXBOT MEMBERSHIP</div><h1>Тарифы и возможности <span>✦</span></h1><p class="muted">Выбирай возможности FLAMEXBOT и дополнительные уровни защиты аккаунта.</p></div>
 <div class="tariff-tabs" role="tablist" aria-label="Разделы тарифов">
  <button type="button" class="tariff-tab" data-tariff-tab="premium" role="tab" aria-selected="true">Тарифы</button>
  <button type="button" class="tariff-tab" data-tariff-tab="addons" role="tab" aria-selected="false">Дополнение</button>
 </div>
 <section class="tariff-tab-panel" data-tariff-panel="premium">
  <div class="tariff-grid">
   <section class="business-card tariff-card ${!premium?'tariff-current':''}">
    <div class="eyebrow">СТАРТ</div><h2>Free</h2>
    <p class="muted">Базовые возможности FLAMEXBOT для обычного использования.</p>
    <ul><li>Telegram Mini App и профиль</li><li>Подключение Telegram Business</li><li>Переписки, отправка текста и файлов</li><li>Друзья, огоньки и ежедневные задания</li><li>Достижения и базовая статистика</li></ul>
    <span class="business-status ${!premium?'is-connected':''}">${!premium?'Твой текущий тариф':'Бесплатно'}</span>
   </section>
   <section class="business-card tariff-card premium-card ${premium&&state.subscription?.plan==='premium'?'tariff-current':''}">
    <div class="eyebrow">БОЛЬШЕ КОНТРОЛЯ</div><h2>⭐ FLAMEX Premium</h2>
    <p class="muted">Дополнительные инструменты для управления Telegram Business-переписками.</p>
    <ul>
     <li><code>.mute</code> — переключатель удаления новых входящих сообщений (повтори для выключения)</li>
     <li><code>.antimute</code> — альтернативная отправка от имени FLAMEXBOT (повтори для выключения)</li>
     <li><code>.antimat</code> — фильтр ненормативной лексики (повтори для выключения)</li>
     <li>Персональный AFK-автоответ и автоматическое прочтение</li>
     <li>Статусы «печатает…» и «записывает голосовое»</li>
     <li>Фильтр стикеров, время профиля по МСК и оформление текста</li>
     <li><b>+2 бесплатные прокрутки колеса каждую неделю</b></li><li><b>+10% к весам редких наград колеса</b></li><li>Бейдж Premium и ранний доступ к новым функциям</li><li>Экспорт выбранной Business-переписки в JSON</li>
    </ul>
    <div class="premium-price-line"><b>100 ⭐</b><span>30 дней · разовая оплата</span></div>
    <span class="business-status ${premium?'is-connected':''}">${premium?'Тариф '+planLabel()+' активен · '+(lifetime?'бессрочно':'до '+expires):'Подписка не активна'}</span>
    ${lifetime?'':'<button class="primary premium-buy-button" id="buy-premium" type="button">'+buyLabel+'</button>'}
    <small class="premium-payment-note">Оплата проходит через Telegram Stars. Срок — 30 дней; повторная покупка продлевает доступ. Автосписания и автопродления нет — продлевай вручную здесь или командой /premium.</small>
   </section>
   
  </div>
  <section class="business-card payment-history-card" aria-labelledby="payment-history-title">
   <div class="payment-history-heading"><div><div class="eyebrow">BILLING</div><h2 id="payment-history-title">История оплат</h2></div><span class="payment-history-count">${paymentHistory?.length||0}/10</span></div>
   ${paymentHistory?.length
     ? '<div class="payment-history-list">'+paymentHistory.map(payment=>'<div class="payment-history-row"><div><b>'+(payment.kind==='addon'?(payment.addon_code==='command_protection'?'Защита от команд':'Дополнение FLAMEXBOT'):'FLAMEX Premium')+'</b><small>'+esc(formatMskDateTime(payment.history_at,{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}))+' · '+esc(String(payment.period_days))+' дней</small></div><strong>'+esc(String(payment.total_amount))+' '+(payment.currency==='XTR'?'⭐':esc(String(payment.currency)))+'</strong></div>').join('')+'</div>'
     : paymentHistoryError
       ? '<p class="muted">Не удалось загрузить историю оплат. Попробуй обновить раздел позже.</p>'
       : '<p class="muted payment-history-empty">Пока нет завершённых оплат подписки. После первой покупки здесь появится история последних 10 платежей.</p>'}
   ${paymentHistoryError&&paymentHistory?.length?'<p class="premium-payment-note">Показана доступная часть истории; некоторые платежи временно не загрузились.</p>':''}
   <small class="premium-payment-note">Показываются только подтверждённые оплаты подписки. Платежи за отдельные дополнения учитываются отдельно.</small>
  </section>
  <div class="business-command-hint"><span>⌘</span><div><b>Команды отправляются прямо в нужной переписке</b><small>Открой Business-диалог с человеком и отправь команду туда. FLAMEXBOT сам определит текущий чат — без @username и ID.</small></div></div>
  <p class="business-note">Антимут отправляет новые сообщения от имени FLAMEXBOT, если собеседник заранее запустил бота. Он не снимает мут в Telegram и не обходит блокировки.</p>
  <section class="business-card trial-card" ${premium?'hidden':''}>
   <div class="eyebrow">ПОПРОБУЙ FLAMEXBOT</div><h2>🎁 Пробный Premium на 3 дня</h2>
   <p class="muted">Один раз на аккаунт. Без оплаты и автоматического продления.</p>
   ${trialUsed?'<span class="business-status">Пробный период уже использован</span>':'<button class="primary" id="claim-trial" type="button">Активировать 3 дня Premium</button>'}
   ${trialRecordError?'<small class="business-warning">Не удалось проверить историю пробного периода.</small>':''}
  </section>
  <section class="business-card wheel-card">
   <div class="eyebrow">LUCKY SPIN</div><h2>🎡 Колесо фортуны</h2>
   <div class="wheel-host" id="wheel-host" aria-label="Колесо фортуны"></div>
   <p class="muted">Прокрутка стоит ${wheelPriceStars} ⭐. Выигрывай Premium на 7, 30 и 90 дней, защиту от команд, бесплатные прокрутки или монеты на баланс: 10, 50, 100 и 250.</p>
   <div class="wheel-odds-controls"><button class="outline small" type="button" id="toggle-wheel-odds" aria-expanded="false">Показать шансы</button><div class="wheel-odds" id="wheel-odds-panel" hidden>${wheelOddsHtml}</div></div>
   <button class="primary" id="spin-wheel" type="button">${(state.profile?.wheel_free_spins||0)>0?'Использовать бесплатную прокрутку':'Крутить за '+wheelPriceStars+' ⭐'}</button>
   <small class="premium-payment-note">На твоём счёте: ${state.profile?.wheel_free_spins||0} бесплатных прокруток. Еженедельно: ${premium?wheelWeeklySpins:0} для текущего тарифа${rareLuck?' · веса редких наград +' + rareLuck + '%':''}.</small>
  </section>
 </section>
 <section class="tariff-tab-panel" data-tariff-panel="addons" hidden>
  <section class="business-card addon-card">
   <div class="addon-card-heading"><div><div class="eyebrow">АККАУНТ И ПРИВАТНОСТЬ</div><h2>🛡 Защита от команд</h2></div><span class="addon-price-pill">15 ⭐</span></div>
   <p class="muted">Запрещает другим пользователям применять команды FLAMEXBOT к вашему Telegram-аккаунту.</p>
   <ul>
    <li>Другие пользователи не смогут использовать на вас команды в Telegram Business.</li>
    <li>Защита проверяется сервером и действует для всех команд, включая команды управления.</li>
    <li>Основатель FLAMEXBOT может использовать команды на любых аккаунтах, даже если защита включена.</li>
    <li>Покупка добавляет 5 дней к текущему сроку, если защита уже активна.</li>
    <li>Обычная переписка остаётся доступной — блокируются команды и их автоматические действия.</li>
   </ul>
   <div class="addon-price-line"><b>15 ⭐</b><span>5 дней · разовая оплата</span></div>
   ${protectionFounder
     ? '<div class="addon-status addon-status-active">Защита Основателя действует постоянно. Покупка не требуется.</div>'
     : protectionActive
       ? '<div class="addon-status addon-status-active">Защита активна до '+formatMskDate(protectionExpires)+'</div>'
       : '<div class="addon-status">Защита пока не активна</div>'}
   ${protectionFounder?'':'<button class="primary addon-buy-button" id="buy-command-protection" type="button">'+protectionLabel+'</button>'}
   <small class="premium-payment-note">Оплата — Telegram Stars. Срок начинается после подтверждения успешного платежа. Продление суммируется с оставшимся временем.</small>
  </section>
  <div class="addon-feature-heading"><div class="eyebrow">ТОЛЬКО ОТДЕЛЬНЫЕ ПОКУПКИ</div><h2>🧩 Дополнения</h2><p class="muted">Здесь только независимые модули, которые покупаются отдельно. Возможности Premium здесь не дублируются.</p></div>
  <p class="business-note">Сейчас доступно отдельное дополнение «Защита от команд» на 5 дней. Новые модули появятся здесь отдельными карточками и не будут смешиваться с тарифами.</p>
 </section>
 <p class="business-note">Управление подпиской: текущий тариф и дата окончания показаны в карточке выше. Premium — разовая покупка без автосписаний. Продление выполняется вручную в этом разделе или командой /premium в личном чате с ботом.  Платёж подтверждается Telegram, доступ открывается только после проверки successful_payment на сервере.</p>`;
 const tabs=[...host.querySelectorAll('[data-tariff-tab]')];
 const panels=[...host.querySelectorAll('[data-tariff-panel]')];
 const showTab=(name)=>{
   const selected=name==='addons'?'addons':'premium';
   tabs.forEach(tab=>{
     const active=tab.dataset.tariffTab===selected;
     tab.classList.toggle('active',active);
     tab.setAttribute('aria-selected',String(active));
   });
   panels.forEach(panel=>{panel.hidden=panel.dataset.tariffPanel!==selected;});
 };
 tabs.forEach(tab=>tab.addEventListener('click',()=>showTab(tab.dataset.tariffTab)));
 showTab(initialTab);

 const waitForInvoiceClose=(webApp,invoiceLink,onStatus)=>{
   if(typeof webApp?.openInvoice!=='function'){
     if(typeof webApp?.openTelegramLink==='function')webApp.openTelegramLink(invoiceLink);
     else window.open(invoiceLink,'_blank','noopener');
     return Promise.resolve(false);
   }
   return new Promise(resolve=>{
     webApp.openInvoice(invoiceLink,async status=>{
       try{await onStatus(status);}
       catch(error){console.error('Telegram invoice callback:',error);toast('Платёж получен, но статус пока не удалось обновить. Открой тарифы ещё раз.');}
       finally{resolve(true);}
     });
   });
 };

 const startTierPurchase=async(button,plan)=>{
   if(!button)return;
   const label='Premium';
   button.disabled=true;button.classList.add('is-loading');button.textContent='Подготавливаем оплату…';
   try{
     const {data,error}=await supabase.functions.invoke('create-premium-invoice',{body:{plan}});
     if(error||data?.error||!data?.invoice_link)throw new Error(data?.error||error?.message||'Не удалось создать ссылку на оплату');
     const webApp=window.Telegram?.WebApp;
     const opened=await waitForInvoiceClose(webApp,data.invoice_link,async status=>{
       if(status==='paid'){
         toast('Оплата принята. Активируем '+label+'…');
         let activated=false;
         for(let attempt=0;attempt<15;attempt++){
           const {data:subscription,error:subscriptionError}=await supabase.from('user_subscriptions')
             .select('plan,expires_at,starts_at').eq('user_id',state.session.user.id).maybeSingle();
           if(subscriptionError)console.warn(label+' status refresh:',subscriptionError.message);
           if(subscription&&subscription.plan===plan&&(!subscription.expires_at||new Date(subscription.expires_at).getTime()>Date.now())){
             state.subscription=subscription;activated=true;break;
           }
           await new Promise(resolve=>setTimeout(resolve,700));
         }
         updateHeaderProfile();
         toast(activated?('⭐ Premium успешно активирован!'):'Платёж получен. Тариф появится после подтверждения Telegram.');
         await renderTariffs(host,'premium');
       }else if(status==='cancelled')toast('Оплата отменена. Списания не произошло.');
       else if(status==='failed')toast('Telegram не смог завершить оплату. Попробуй ещё раз.');
       else if(status==='pending')toast('Платёж обрабатывается. Тариф появится после подтверждения Telegram.');
     });
     if(!opened)toast('Открываем счёт Telegram Stars');
   }catch(error){toast('Оплата не запущена: '+(error?.message||'неизвестная ошибка'));}
   finally{
     if(host.contains(button)){
       button.disabled=false;button.classList.remove('is-loading');
       button.textContent=buyLabel;
     }
   }
 };
 host.querySelector('#buy-premium')?.addEventListener('click',event=>startTierPurchase(event.currentTarget,'premium'));
 
 const trialButton=host.querySelector('#claim-trial');
 trialButton?.addEventListener('click',async()=>{
   trialButton.disabled=true;trialButton.textContent='Активируем…';
   try{
     const {data:expiry,error}=await supabase.rpc('claim_flamexbot_trial');
     if(error)throw error;
     const {data:subscription,error:subError}=await supabase.from('user_subscriptions').select('plan,expires_at,starts_at').eq('user_id',state.session.user.id).maybeSingle();
     if(subError)throw subError;
     state.subscription=subscription;updateHeaderProfile();
     toast('🎁 Premium активирован на 3 дня — до '+formatMskDateTime(expiry,{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}));
     await renderTariffs(host,'premium');
   }catch(error){toast('Не удалось активировать пробный период: '+(error.message||'ошибка'));trialButton.disabled=false;trialButton.textContent='Активировать 3 дня Premium';}
 });
 const oddsToggle=host.querySelector('#toggle-wheel-odds');
 if(oddsToggle)oddsToggle.addEventListener('click',()=>{const panel=host.querySelector('#wheel-odds-panel');if(!panel)return;const opening=panel.hidden;panel.hidden=!opening;oddsToggle.textContent=opening?'Скрыть шансы':'Показать шансы';oddsToggle.setAttribute('aria-expanded',String(opening));});
 const wheelSectors=buildSectors(wheelOddsRows);
 activeFortuneWheel=createWheel(host.querySelector('#wheel-host'),wheelSectors);
 const wheelButton=host.querySelector('#spin-wheel');
 const wheelUnavailable=Boolean(wheelOddsError)||wheelOddsTotal<=0||!wheelSectors.length;
 if(wheelButton&&wheelUnavailable){wheelButton.disabled=true;wheelButton.textContent='Колесо временно недоступно';wheelButton.title='Нет доступных наград или не удалось загрузить шансы';}
 wheelButton?.addEventListener('click',async()=>{
   if(wheelUnavailable){toast('Колесо временно недоступно: нет активных наград.');return;}
   const freeSpinStorageKey='flamexbot:wheel-free-spin:'+state.session.user.id;
   let freeSpinRequestId=null;
   try{freeSpinRequestId=sessionStorage.getItem(freeSpinStorageKey)||state.pendingWheelSpinRequestId||null;}catch{freeSpinRequestId=state.pendingWheelSpinRequestId||null;}
   const freeSpin=(Number(state.profile?.wheel_free_spins||0)>0)||Boolean(freeSpinRequestId);
   if(freeSpin){
     if(!freeSpinRequestId){
       if(!globalThis.crypto?.randomUUID){toast('Браузер не поддерживает безопасные запросы прокрутки. Обнови Telegram.');return;}
       freeSpinRequestId=crypto.randomUUID();
     }
     state.pendingWheelSpinRequestId=freeSpinRequestId;
     try{sessionStorage.setItem(freeSpinStorageKey,freeSpinRequestId);}catch{}
   }
   wheelButton.disabled=true;wheelButton.textContent=freeSpin?'Используем прокрутку…':'Создаём счёт…';activeFortuneWheel?.startWaiting();
   try{
     const {data,error}=await supabase.functions.invoke('create-wheel-invoice',{body:freeSpin?{action:'free_spin',request_id:freeSpinRequestId}:{}});
     if(error||data?.error)throw new Error(data?.error||error?.message||'Не удалось выполнить прокрутку');
     if(freeSpin&&data?.free_spin===true){
       try{sessionStorage.removeItem(freeSpinStorageKey);}catch{}
       state.pendingWheelSpinRequestId=null;
       const prize=data.prize||{};
       if(prize.prize_type)await animateFortuneWheel(prize);
       const {data:profile,error:profileError}=await supabase.from('profiles').select('wheel_free_spins,command_protection_expires_at').eq('id',state.session.user.id).maybeSingle();
       if(profileError)console.warn('Wheel profile refresh:',profileError.message);
       state.profile={...(state.profile||{}),wheel_free_spins:profile?.wheel_free_spins??Math.max(0,Number(state.profile?.wheel_free_spins||0)-1),command_protection_expires_at:profile?.command_protection_expires_at??state.profile?.command_protection_expires_at};
       if(String(prize.prize_type||'').startsWith('premium_')){
         const {data:subscription,error:subscriptionError}=await supabase.from('user_subscriptions').select('plan,expires_at,starts_at').eq('user_id',state.session.user.id).maybeSingle();
         if(subscriptionError)console.warn('Wheel subscription refresh:',subscriptionError.message);
         else state.subscription=subscription;
       }
       toast(prize.prize_label?'🎉 Выпало: '+prize.prize_label:'🎉 Бесплатная прокрутка выполнена. Награда начислена.');
       updateHeaderProfile();await renderTariffs(host,'premium');return;
     }
     if(!data?.invoice_link)throw new Error('Telegram не вернул ссылку на оплату прокрутки');
     const webApp=window.Telegram?.WebApp;
     const opened=await waitForInvoiceClose(webApp,data.invoice_link,async status=>{
       if(status==='paid'){
         toast('Оплата принята. Определяем награду…');
         let result=null;
         for(let attempt=0;attempt<18;attempt++){
           const {data:order,error:orderError}=await supabase.from('flamexbot_wheel_orders').select('status,prize_label,prize_type').eq('id',data.order_id).maybeSingle();
           if(orderError)console.warn('Wheel status:',orderError.message);
           if(order?.status==='paid'){result=order;break;}
           await new Promise(resolve=>setTimeout(resolve,600));
         }
         if(result)await animateFortuneWheel(result);
         toast(result?'🎉 Выпало: '+result.prize_label:'Платёж принят. Награда появится после подтверждения Telegram.');
         const {data:profile}=await supabase.from('profiles').select('wheel_free_spins,command_protection_expires_at').eq('id',state.session.user.id).maybeSingle();
         state.profile={...(state.profile||{}),wheel_free_spins:profile?.wheel_free_spins||0,command_protection_expires_at:profile?.command_protection_expires_at};
         if(result&&(/^premium_/.test(result.prize_type||''))){
           const {data:subscription}=await supabase.from('user_subscriptions').select('plan,expires_at,starts_at').eq('user_id',state.session.user.id).maybeSingle();
           state.subscription=subscription;
         }
         await renderTariffs(host,'premium');
       }else if(status==='cancelled')toast('Оплата отменена.');
       else if(status==='failed')toast('Telegram не смог завершить оплату.');
     });
     if(!opened)toast('Счёт открыт в Telegram.');
   }catch(error){toast('Колесо: '+(error.message||'ошибка'));}
   finally{activeFortuneWheel?.stopWaiting();if(host.contains(wheelButton)){wheelButton.disabled=wheelUnavailable;wheelButton.textContent=wheelUnavailable?'Колесо временно недоступно':(state.profile?.wheel_free_spins||0)>0?'Использовать бесплатную прокрутку':'Крутить за '+wheelPriceStars+' ⭐';}}
 });
 const addonButton=host.querySelector('#buy-command-protection');
 addonButton?.addEventListener('click',async()=>{
   addonButton.disabled=true;addonButton.classList.add('is-loading');addonButton.textContent='Подготавливаем оплату…';
   try{
     const {data,error}=await supabase.functions.invoke('create-command-protection-invoice');
     if(error||data?.error||!data?.invoice_link)throw new Error(data?.error||error?.message||'Не удалось создать счёт на защиту');
     const webApp=window.Telegram?.WebApp;
     const opened=await waitForInvoiceClose(webApp,data.invoice_link,async status=>{
       if(status==='paid'){
         toast('Оплата принята. Включаем защиту…');
         let activated=false;
         for(let attempt=0;attempt<15;attempt++){
           const {data:profile,error:profileError}=await supabase.from('profiles')
             .select('command_protection_expires_at').eq('id',state.session.user.id).maybeSingle();
           if(profileError)console.warn('Command protection refresh:',profileError.message);
           const expiry=profile?.command_protection_expires_at||null;
           if(expiry&&new Date(expiry).getTime()>Date.now()){
             state.profile={...(state.profile||{}),command_protection_expires_at:expiry};
             activated=true;break;
           }
           await new Promise(resolve=>setTimeout(resolve,700));
         }
         updateHeaderProfile();
         toast(activated?'🛡 Защита от команд активирована на 5 дней!':'Платёж получен. Защита появится после подтверждения Telegram.');
         await renderTariffs(host,'addons');
       }else if(status==='cancelled')toast('Оплата отменена. Списания не произошло.');
       else if(status==='failed')toast('Telegram не смог завершить оплату. Попробуй ещё раз.');
       else if(status==='pending')toast('Платёж обрабатывается. Защита включится после подтверждения Telegram.');
     });
     if(!opened)toast('Открываем счёт Telegram Stars');
   }catch(error){toast('Не удалось купить защиту: '+(error?.message||'неизвестная ошибка'));}
   finally{if(host.contains(addonButton)){addonButton.disabled=false;addonButton.classList.remove('is-loading');addonButton.textContent=protectionLabel;}}
 });
}


function effectiveStreakDays(streak) {
  if(!streak)return 0;
  const days=Math.max(0,Number(streak.current_days)||0);
  if(!days)return 0;
  if(streak.expires_at)return new Date(streak.expires_at).getTime()>Date.now()?days:0;
  if(!streak.last_activity_date)return 0;
  const today=moscowDateKey();
  const yesterday=moscowDateKey(new Date(Date.now()-86400000));
  return streak.last_activity_date===today||streak.last_activity_date===yesterday?days:0;
}

async function renderFriends(host) {
  const uid=state.session.user.id;
  const [friendRows,incomingResult,outgoingResult,streakResult,searchResult]=await Promise.all([
    supabase.from('friendships').select('user_low,user_high').or(`user_low.eq.${uid},user_high.eq.${uid}`),
    supabase.from('friend_requests').select('id,sender_id,created_at').eq('receiver_id',uid).eq('status','pending').order('created_at',{ascending:false}),
    supabase.from('friend_requests').select('id,receiver_id,created_at').eq('sender_id',uid).eq('status','pending').order('created_at',{ascending:false}),
    supabase.from('streaks').select('*').or(`user_low.eq.${uid},user_high.eq.${uid}`),
    state.friendSearchQuery.length>=2
      ?supabase.rpc('search_flamexbot_profiles',{p_query:state.friendSearchQuery,p_limit:15})
      :Promise.resolve({data:[],error:null})
  ]);
  const friends=friendRows.data||[],incoming=incomingResult.data||[],outgoing=outgoingResult.data||[];
  const friendIds=friends.map(row=>row.user_low===uid?row.user_high:row.user_low);
  const ids=[...new Set([...friendIds,...incoming.map(row=>row.sender_id),...outgoing.map(row=>row.receiver_id),...(searchResult.data||[]).map(row=>row.id)])];
  const {data:profiles,error:profileError}=ids.length
    ?await supabase.rpc('flamexbot_public_profiles_by_ids',{p_profile_ids:ids})
    :{data:[],error:null};
  const profileMap=new Map((profiles||[]).map(row=>[row.id,row]));
  const friendSet=new Set(friendIds),incomingMap=new Map(incoming.map(row=>[row.sender_id,row])),outgoingMap=new Map(outgoing.map(row=>[row.receiver_id,row]));
  const streakMap=new Map((streakResult.data||[]).map(row=>[row.user_low===uid?row.user_high:row.user_low,row]));
  let favoriteIds=[];
  try{favoriteIds=JSON.parse(localStorage.getItem('flamexbot-favorite-friends')||'[]');if(!Array.isArray(favoriteIds))favoriteIds=[];}catch{favoriteIds=[];}
  const favoriteSet=new Set(favoriteIds);
  const nameOf=id=>profileMap.get(id)?.display_name||profileMap.get(id)?.username||'Пользователь';
  friendIds.sort((a,b)=>(Number(favoriteSet.has(b))-Number(favoriteSet.has(a)))||effectiveStreakDays(streakMap.get(b))-effectiveStreakDays(streakMap.get(a))||nameOf(a).localeCompare(nameOf(b),'ru'));
  const renderCard=(profile,subtitle,actions='')=>{
    if(!profile)return '';
    const badges=profile.show_badges===false?[]:(profile.badge_codes||[]);
    return `<article class="friend-card" data-profile-row="${esc(profile.id)}"><div class="friend-card-main">
      ${avatar(profile.avatar_url,profile.display_name||profile.username,'avatar-lg')}
      <div class="friend-card-identity"><b>${esc(profile.display_name||profile.username||'Пользователь')} ${verifiedMarkMarkup(badges.includes('verified'))} ${badgeMarkup(badges,false,false)} ${titleMarkup(profile.title_codes||[])}</b>
      <small>${esc(subtitle)}</small></div></div><div class="friend-card-actions">${actions}</div></article>`;
  };
  const friendsHtml=friendIds.map(id=>{
    const p=profileMap.get(id);if(!p)return '';
    const streak=streakMap.get(id),days=effectiveStreakDays(streak);
    const status=days>0?'Огонёк горит · '+days+' дн.':streak?.best_days?'Огонёк погас · рекорд '+streak.best_days+' дн.':'Огонёк ещё не зажжён';
    const isFavorite=favoriteSet.has(id),handle=String(p.telegram_username||'').replace(/^@/,'').replace(/[^A-Za-z0-9_]/g,'');
    const link=handle?'<a class="friend-link" href="https://t.me/'+handle+'" target="_blank" rel="noopener noreferrer">Telegram ↗</a>':'';
    return renderCard(p,status,link+
      '<button class="outline small" type="button" data-friend-profile="'+esc(id)+'">Профиль</button>'+
      '<button class="outline small '+(isFavorite?'is-favorite':'')+'" type="button" data-friend-favorite="'+esc(id)+'">'+(isFavorite?'★ Закреплён':'☆ Закрепить')+'</button>'+
      '<button class="outline small danger" type="button" data-friend-remove="'+esc(id)+'">Удалить</button>');
  }).join('');
  const incomingHtml=incoming.map(row=>{
    const p=profileMap.get(row.sender_id);if(!p)return '';
    return renderCard(p,'Заявка · '+formatMskDate(row.created_at),
      '<button class="primary small" data-friend-response="accepted" data-request-id="'+row.id+'">Принять</button><button class="outline small" data-friend-response="rejected" data-request-id="'+row.id+'">Отклонить</button>');
  }).join('');
  const outgoingHtml=outgoing.map(row=>{
    const p=profileMap.get(row.receiver_id);if(!p)return '';
    return renderCard(p,'Ожидает принятия · '+formatMskDate(row.created_at),'<button class="outline small" data-friend-cancel="'+row.id+'">Отменить заявку</button>');
  }).join('');
  const searchHtml=(searchResult.data||[]).map(row=>{
    const p=profileMap.get(row.id);if(!p)return '';
    const alreadyFriend=friendSet.has(p.id),requestIn=incomingMap.get(p.id),requestOut=outgoingMap.get(p.id);
    const action=alreadyFriend?'<span class="friend-state-pill">✓ Вы друзья</span>'
      :requestIn?'<span class="friend-state-pill">Входящая заявка</span>'
      :requestOut?'<button class="outline small" data-friend-cancel="'+requestOut.id+'">Отменить заявку</button>'
      :'<button class="primary small" data-friend-send="'+esc(p.id)+'">＋ Добавить</button>';
    return renderCard(p,'@'+(p.telegram_username||p.username||''),action);
  }).join('');
  const activeCount=friendIds.filter(id=>effectiveStreakDays(streakMap.get(id))>0).length;
  host.innerHTML=`<div class="page-heading"><div class="eyebrow">ТВОЙ КРУГ ОБЩЕНИЯ</div><h1>Друзья <span>👥</span></h1><p class="muted">Дружба создаётся только после принятия заявки. Титул «Друг разработчика» выдаётся автоматически за подтверждённую связь с разработчиком.</p></div>
    <section class="friends-search-panel"><div class="section-heading"><div><div class="eyebrow">ПОИСК УЧАСТНИКОВ</div><h3>Найти друга</h3></div><span class="friend-counter">${friendIds.length} друзей</span></div>
      <form id="friend-search-form" class="friend-search-form"><input name="query" value="${esc(state.friendSearchQuery)}" maxlength="48" placeholder="Имя, никнейм или @username" autocomplete="off"/><button class="primary" type="submit">Найти</button></form>
      <small class="friend-search-hint">Показываются только открытые профили FLAMEXBOT.</small>
      <div class="friend-list friend-search-results">${state.friendSearchQuery.length<2?'<div class="empty-state">Введи минимум 2 символа.</div>':searchResult.error?'<div class="business-warning">Не удалось выполнить поиск.</div>':searchHtml||'<div class="empty-state">Ничего не найдено.</div>'}</div>
    </section>
    <div class="friends-columns">
      <section class="friends-section"><div class="section-heading"><div><div class="eyebrow">ТВОЁ СООБЩЕСТВО</div><h3>Мои друзья</h3></div><span class="friend-counter">${friendIds.length} · ${activeCount} с огоньком</span></div>
        <label class="friend-list-filter"><span>⌕</span><input id="friend-list-filter" type="search" maxlength="48" placeholder="Поиск среди друзей…" autocomplete="off"/></label>
        <div class="friend-list" id="my-friend-list">${friendsHtml||'<div class="empty-state">Пока нет друзей. Найди знакомых через поиск выше.</div>'}</div></section>
      <section class="friends-section"><div class="section-heading"><div><div class="eyebrow">ВХОДЯЩИЕ</div><h3>Заявки в друзья</h3></div><span class="friend-counter">${incoming.length}</span></div>
        <div class="friend-list">${incomingHtml||'<div class="empty-state">Новых заявок нет.</div>'}</div>
        <div class="outgoing-heading"><b>Отправленные</b><span>${outgoing.length}</span></div><div class="friend-list">${outgoingHtml||'<div class="empty-state compact-empty">Ты пока никого не приглашал.</div>'}</div>
      </section>
    </div>
    ${friendRows.error||incomingResult.error||outgoingResult.error||streakResult.error||profileError||searchResult.error?'<p class="business-warning">Часть данных друзей не загрузилась. Обнови раздел.</p>':''}
    <section class="friend-profile-panel" id="friend-profile-panel" hidden></section>`;
  async function removeFriend(id){
    if(!confirm('Удалить пользователя из друзей? Совместный огонёк тоже будет удалён.'))return;
    const {error}=await supabase.rpc('remove_flamexbot_friend',{p_friend_id:id});
    if(error){toast(error.message||'Не удалось удалить друга.');return;}
    toast('Пользователь удалён из друзей.');await renderFriends(host);
  }
  async function openFriendProfile(id){
    const p=profileMap.get(id);if(!p||!friendSet.has(id))return;
    const panel=host.querySelector('#friend-profile-panel');if(!panel)return;
    const streak=streakMap.get(id);
    const {data:activity,error:activityError}=streak?.id
      ?await supabase.from('streak_daily_activity').select('activity_date,message_count').eq('streak_id',streak.id).eq('user_id',uid).order('activity_date',{ascending:false}).limit(14)
      :{data:[],error:null};
    const myMessages=(activity||[]).reduce((sum,row)=>sum+(Number(row.message_count)||0),0);
    const badges=p.show_badges===false?[]:(p.badge_codes||[]);
    const handle=String(p.telegram_username||'').replace(/^@/,'').replace(/[^A-Za-z0-9_]/g,'');
    panel.hidden=false;
    panel.innerHTML=`<div class="friend-profile-top"><div class="friend-profile-identity">${avatar(p.avatar_url,p.display_name||p.username,'avatar-xl')}<div><div class="eyebrow">ПРОФИЛЬ ДРУГА</div><h3>${esc(p.display_name||p.username||'Пользователь')} ${verifiedMarkMarkup(badges.includes('verified'))}</h3><p>${p.telegram_username?'@'+esc(p.telegram_username):'Telegram не указан'} ${badgeMarkup(badges,false,false)} ${titleMarkup(p.title_codes||[])}</p></div></div><button class="outline small" type="button" id="friend-profile-close">Закрыть ×</button></div>
      ${p.show_activity!==false?`<div class="friend-profile-stats"><div><small>ОГОНЁК СЕЙЧАС</small><b>${effectiveStreakDays(streak)} дн.</b></div><div><small>ЛИЧНЫЙ РЕКОРД СЕРИИ</small><b>${Number(streak?.best_days)||0} дн.</b></div><div><small>ТВОИ СООБЩЕНИЯ В СЕРИИ</small><b>${myMessages}</b></div></div>`:''}
      <div class="friend-profile-meta"><span>В FLAMEXBOT с <b>${p.created_at?formatMskDate(p.created_at):'дата неизвестна'}</b></span>${handle?'<a class="friend-link" href="https://t.me/'+handle+'" target="_blank" rel="noopener noreferrer">Открыть Telegram ↗</a>':''}<button class="outline small danger" type="button" id="friend-profile-remove">Удалить из друзей</button></div>
      ${p.show_activity!==false?`<div class="friend-profile-history"><div class="eyebrow">ИСТОРИЯ ОГОНЬКА</div><p>${activityError?'Не удалось загрузить историю активности.':activity?.length?'Твои дни активности в этой совместной серии:':'История активности пока не появилась.'}</p><div class="friend-activity-days">${(activity||[]).map(row=>`<div><b>${formatMskDate(row.activity_date,{day:'numeric',month:'short'})}</b><small>${Number(row.message_count)||0} сообщ.</small></div>`).join('')}</div><small class="friend-profile-privacy">Показывается только твоя активность в общей серии. Личные достижения и статистика друга не раскрываются.</small></div>`:''}`;
    panel.scrollIntoView({behavior:'smooth',block:'nearest'});
    panel.querySelector('#friend-profile-close')?.addEventListener('click',()=>{panel.hidden=true;panel.innerHTML='';});
    panel.querySelector('#friend-profile-remove')?.addEventListener('click',()=>removeFriend(id));
  }
  host.querySelectorAll('[data-friend-profile]').forEach(button=>button.addEventListener('click',()=>openFriendProfile(button.dataset.friendProfile)));
  host.querySelectorAll('[data-friend-favorite]').forEach(button=>button.addEventListener('click',async()=>{
    const id=button.dataset.friendFavorite;
    const next=favoriteSet.has(id)?favoriteIds.filter(value=>value!==id):[...favoriteIds,id];
    try{localStorage.setItem('flamexbot-favorite-friends',JSON.stringify(next));}catch{toast('Не удалось сохранить избранное на этом устройстве.');return;}
    await renderFriends(host);
  }));
  host.querySelectorAll('[data-friend-remove]').forEach(button=>button.addEventListener('click',()=>removeFriend(button.dataset.friendRemove)));
  host.querySelector('#friend-list-filter')?.addEventListener('input',event=>{
    const query=String(event.currentTarget.value||'').trim().toLocaleLowerCase('ru');
    host.querySelectorAll('#my-friend-list .friend-card').forEach(card=>{const text=card.querySelector('.friend-card-identity')?.textContent?.toLocaleLowerCase('ru')||'';card.hidden=Boolean(query)&&!text.includes(query);});
  });
  host.querySelector('#friend-search-form')?.addEventListener('submit',event=>{
    event.preventDefault();state.friendSearchQuery=String(new FormData(event.currentTarget).get('query')||'').trim();renderFriends(host);
  });
  host.querySelectorAll('[data-friend-send]').forEach(button=>button.addEventListener('click',async()=>{
    button.disabled=true;const {error}=await supabase.rpc('send_flamexbot_friend_request',{p_receiver_id:button.dataset.friendSend});
    if(error)toast(error.message||'Не удалось отправить заявку.');else toast('Заявка отправлена. Она появится у получателя для принятия.');
    await renderFriends(host);
  }));
  host.querySelectorAll('[data-friend-response]').forEach(button=>button.addEventListener('click',async()=>{
    button.disabled=true;const {error}=await supabase.rpc('respond_flamexbot_friend_request',{p_request_id:button.dataset.requestId,p_response:button.dataset.friendResponse});
    if(error)toast(error.message||'Не удалось обработать заявку.');else toast(button.dataset.friendResponse==='accepted'?'Теперь вы друзья!':'Заявка отклонена');
    await renderFriends(host);
  }));
  host.querySelectorAll('[data-friend-cancel]').forEach(button=>button.addEventListener('click',async()=>{
    if(!confirm('Отменить отправленную заявку?'))return;
    button.disabled=true;const {error}=await supabase.rpc('cancel_flamexbot_friend_request',{p_request_id:button.dataset.friendCancel});
    if(error)toast(error.message||'Не удалось отменить заявку.');else toast('Заявка отменена.');
    await renderFriends(host);
  }));
}

async function renderPublicUsers(host) {
  const uid=state.session.user.id,pageSize=24;
  let rows=[],total=0,friendIds=new Set(),incomingIds=new Set(),outgoingIds=new Set();
  host.innerHTML='<div class="page-loading"><strong>Загружаем каталог FLAMEXBOT…</strong></div>';
  async function loadRows(){
    const [directoryResult,friendsResult,incomingResult,outgoingResult]=await Promise.all([
      supabase.rpc('list_flamexbot_public_profiles',{p_query:state.directoryQuery||null,p_limit:pageSize,p_offset:state.directoryOffset}),
      supabase.from('friendships').select('user_low,user_high').or(`user_low.eq.${uid},user_high.eq.${uid}`),
      supabase.from('friend_requests').select('sender_id').eq('receiver_id',uid).eq('status','pending'),
      supabase.from('friend_requests').select('receiver_id').eq('sender_id',uid).eq('status','pending')
    ]);
    if(directoryResult.error)throw directoryResult.error;
    const rawRows=directoryResult.data||[];
    const ids=rawRows.map(row=>row.id);
    const summary=ids.length?await supabase.rpc('flamexbot_public_profiles_by_ids',{p_profile_ids:ids}):{data:[],error:null};
    if(summary.error)throw summary.error;
    const profileMap=new Map((summary.data||[]).map(profile=>[profile.id,profile]));
    rows=rawRows.map(row=>({...row,...(profileMap.get(row.id)||{})}));
    total=Number(rows[0]?.total_count||0);
    friendIds=new Set((friendsResult.data||[]).map(row=>row.user_low===uid?row.user_high:row.user_low));
    incomingIds=new Set((incomingResult.data||[]).map(row=>row.sender_id));
    outgoingIds=new Set((outgoingResult.data||[]).map(row=>row.receiver_id));
  }
  function card(profile){
    const badges=profile.show_badges===false?[]:(profile.badge_codes||[]);
    const isFriend=friendIds.has(profile.id),isIncoming=incomingIds.has(profile.id),isOutgoing=outgoingIds.has(profile.id);
    const status=isFriend?'<span class="friend-state-pill">✓ Вы друзья</span>':isIncoming?'<span class="friend-state-pill">Входящая заявка</span>':isOutgoing?'<span class="friend-state-pill">Ожидает принятия</span>':'';
    const add=!isFriend&&!isIncoming&&!isOutgoing&&profile.id!==uid?'<button class="primary small" data-directory-add="'+esc(profile.id)+'">＋ Добавить</button>':'';
    return `<article class="directory-card"><button class="directory-profile-trigger" type="button" data-directory-profile="${esc(profile.id)}">${avatar(profile.avatar_url,profile.display_name||profile.username,'avatar-lg')}<span><b>${esc(profile.display_name||profile.username||'Пользователь')}</b><small>${profile.telegram_username?'@'+esc(profile.telegram_username):'Участник FLAMEXBOT'}</small><span class="directory-titles">${titleMarkup(profile.title_codes||[])} ${badgeMarkup(badges,false,false)}</span></span></button><div class="directory-card-action">${status}${add}</div></article>`;
  }
  function render(){
    host.innerHTML=`<section class="directory-heading"><div class="eyebrow">FLAMEXBOT COMMUNITY</div><h1>Все пользователи</h1><p class="muted">Каталог участников FLAMEXBOT с открытыми профилями. Он не является глобальным списком Telegram.</p>
      <form id="directory-search-form" class="directory-search-form"><input name="query" maxlength="64" value="${esc(state.directoryQuery)}" placeholder="Имя, никнейм или @username" autocomplete="off"/><button class="primary" type="submit">Найти</button></form>
      <div class="directory-result-meta"><span>${total} открытых профилей</span><span>Показано ${rows.length} из ${total}</span></div></section>
      <div class="directory-grid">${rows.map(card).join('')||'<div class="empty-state">Открытых профилей по запросу не найдено.</div>'}</div>
      <div class="directory-pagination"><button class="outline small" id="directory-prev" ${state.directoryOffset<=0?'disabled':''}>← Назад</button><span>Страница ${Math.floor(state.directoryOffset/pageSize)+1} / ${Math.max(1,Math.ceil(total/pageSize))}</span><button class="outline small" id="directory-next" ${state.directoryOffset+pageSize>=total?'disabled':''}>Далее →</button></div>
      <section class="directory-profile-panel" id="directory-profile-panel" hidden></section>`;
    host.querySelector('#directory-search-form')?.addEventListener('submit',async event=>{event.preventDefault();state.directoryQuery=String(new FormData(event.currentTarget).get('query')||'').trim();state.directoryOffset=0;await refresh();});
    host.querySelector('#directory-prev')?.addEventListener('click',async()=>{state.directoryOffset=Math.max(0,state.directoryOffset-pageSize);await refresh();});
    host.querySelector('#directory-next')?.addEventListener('click',async()=>{if(state.directoryOffset+pageSize<total){state.directoryOffset+=pageSize;await refresh();}});
    host.querySelectorAll('[data-directory-profile]').forEach(button=>button.addEventListener('click',()=>showProfile(button.dataset.directoryProfile)));
    host.querySelectorAll('[data-directory-add]').forEach(button=>button.addEventListener('click',async()=>{button.disabled=true;const {error}=await supabase.rpc('send_flamexbot_friend_request',{p_receiver_id:button.dataset.directoryAdd});if(error)toast(error.message||'Не удалось отправить заявку.');else toast('Заявка отправлена. Дружба появится после принятия.');await refresh();}));
  }
  async function showProfile(id){
    const profile=rows.find(row=>row.id===id);if(!profile)return;
    const panel=host.querySelector('#directory-profile-panel');if(!panel)return;
    const badges=profile.show_badges===false?[]:(profile.badge_codes||[]);
    const isFriend=friendIds.has(id),incoming=incomingIds.has(id),outgoing=outgoingIds.has(id);
    const action=isFriend?'<span class="friend-state-pill">✓ Вы друзья</span>':incoming?'<span class="friend-state-pill">Есть входящая заявка</span>':outgoing?'<span class="friend-state-pill">Заявка отправлена</span>':id!==uid?'<button class="primary" id="directory-profile-add">＋ Добавить в друзья</button>':'<span class="friend-state-pill">Это твой профиль</span>';
    panel.hidden=false;
    panel.innerHTML=`<div class="directory-profile-top">${avatar(profile.avatar_url,profile.display_name||profile.username,'avatar-xl')}<div><div class="eyebrow">ПУБЛИЧНЫЙ ПРОФИЛЬ</div><h2>${esc(profile.display_name||profile.username||'Пользователь')}</h2><p>${profile.telegram_username?'@'+esc(profile.telegram_username):'Участник FLAMEXBOT'}</p><div class="profile-badge-row">${titleMarkup(profile.title_codes||[])} ${badgeMarkup(badges,false,false)}</div></div><button class="outline small" type="button" id="directory-profile-close">Закрыть ×</button></div>
      <div class="directory-profile-actions">${action}</div><small class="muted">Показаны только публичные сведения. Личные сообщения, телефон, Telegram ID и технические идентификаторы не раскрываются.</small>`;
    panel.scrollIntoView({behavior:'smooth',block:'nearest'});
    panel.querySelector('#directory-profile-close')?.addEventListener('click',()=>{panel.hidden=true;panel.innerHTML='';});
    panel.querySelector('#directory-profile-add')?.addEventListener('click',async event=>{event.currentTarget.disabled=true;const {error}=await supabase.rpc('send_flamexbot_friend_request',{p_receiver_id:id});if(error)toast(error.message||'Не удалось отправить заявку.');else toast('Заявка отправлена.');await refresh();const refreshed=host.querySelector(`[data-directory-profile="${id}"]`);refreshed?.click();});
  }
  async function refresh(){
    try{await loadRows();render();}
    catch(error){host.innerHTML='<div class="business-warning">Не удалось загрузить каталог: '+esc(error?.message||'ошибка')+'</div><button class="outline" type="button" id="directory-retry">Повторить</button>';host.querySelector('#directory-retry')?.addEventListener('click',refresh);}
  }
  await refresh();
}

async function renderYearRecap(host) {
  host.innerHTML='<div class="page-loading"><strong>Собираем итоги 2026…</strong></div>';
  const {data,error}=await supabase.rpc('get_flamexbot_2026_recap');
  if(error||!data){host.innerHTML='<div class="business-warning">Не удалось загрузить итоги: '+esc(error?.message||'нет данных')+'</div><button class="outline" type="button" id="recap-retry">Повторить</button>';host.querySelector('#recap-retry')?.addEventListener('click',()=>renderYearRecap(host));return;}
  state.recapData=data;
  const fmt=value=>value===null||value===undefined?'—':typeof value==='string'?value:Number(value).toLocaleString('ru-RU');
  const metrics=[['Отправлено сообщений',data.messages_sent,'💬'],['Получено сообщений',data.messages_received,'📩'],['Активных дней',data.active_days,'◷'],['Выполнено заданий',data.daily_tasks_completed,'✓'],['Получено достижений',data.achievements_earned,'✦'],['Вращений колеса',data.wheel_spins,'◌'],['Новых друзей',data.friends_added,'♧'],['Стикеров добавлено в групповые паки',data.group_stickers_added,'◇'],['Рекорд огонька',data.best_streak_days===null?null:String(data.best_streak_days)+' дн.','♨']];
  const monthly=data.messages_by_month||[],maxMonthly=Math.max(1,...monthly.map(row=>Number(row.sent)||0));
  const monthName=value=>{const d=new Date(value);return Number.isNaN(d.getTime())?String(value):new Intl.DateTimeFormat('ru-RU',{month:'short',timeZone:'Europe/Moscow'}).format(d);};
  host.innerHTML=`<section class="recap-hero"><div class="eyebrow">1 ЯНВАРЯ — 31 ДЕКАБРЯ 2026 · EUROPE/MOSCOW</div><div class="recap-hero-art">${featureIllustration('year-recap','Итоги 2026','recap-hero-art-img')}</div><h1>Твой год в FLAMEXBOT</h1><p>События, которые действительно сохранились в данных твоего аккаунта.</p><span class="recap-coverage-chip">${data.history_complete?'Полная история':'Частичная история'}</span></section>
    <div class="recap-honesty"><b>Важно о полноте данных</b><p>Статистика основана на событиях FLAMEXBOT, которые удалось сохранить за год. Она не включает всю переписку Telegram и может не отражать активность вне доступной истории.</p><small>${data.coverage_start?'Доступная история сообщений начинается: '+formatMskDateTime(data.coverage_start,{day:'numeric',month:'long',year:'numeric'}):'Период доступной истории сообщений не установлен.'}</small></div>
    <section class="recap-metric-grid">${metrics.map(([label,value,icon])=>`<article class="recap-metric"><span>${icon}</span><small>${label}</small><b>${fmt(value)}</b></article>`).join('')}</section>
    <section class="recap-monthly"><div class="section-heading"><div><div class="eyebrow">MESSAGES BY MONTH</div><h3>Активность по месяцам</h3></div></div>${monthly.length?`<div class="recap-chart">${monthly.map(row=>`<div class="recap-bar-wrap" title="${monthName(row.month)}: ${Number(row.sent)||0}"><b>${Number(row.sent)||0}</b><div class="recap-bar" style="--bar-height:${Math.max(3,Math.round((Number(row.sent)||0)/maxMonthly*100))}%"></div><small>${monthName(row.month)}</small></div>`).join('')}</div>`:'<div class="empty-state">За период не найдено записанных помесячных событий.</div>'}</section>
    <button class="primary recap-share-button" id="year-recap-share" type="button">Поделиться итогами ↗</button>`;
  host.querySelector('#year-recap-share')?.addEventListener('click',async event=>{
    const button=event.currentTarget;button.disabled=true;button.textContent='Готовим карточку…';
    try{
      const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=1350;const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas недоступен');
      const gradient=ctx.createLinearGradient(0,0,1080,1350);gradient.addColorStop(0,'#171126');gradient.addColorStop(1,'#0b0b13');ctx.fillStyle=gradient;ctx.fillRect(0,0,1080,1350);
      ctx.strokeStyle='#7d56b8';ctx.lineWidth=3;ctx.strokeRect(44,44,992,1262);ctx.fillStyle='#ffd36d';ctx.font='700 36px Arial';ctx.fillText('FLAMEXBOT · 2026',88,124);
      ctx.fillStyle='#fff';ctx.font='700 72px Arial';ctx.fillText('Твой год',88,245);ctx.fillText('в FLAMEXBOT',88,330);
      const shareMetrics=[['Сообщения',data.messages_sent],['Активные дни',data.active_days],['Задания',data.daily_tasks_completed],['Огонёк',data.best_streak_days===null?null:data.best_streak_days+' дн.']];
      shareMetrics.forEach((item,index)=>{const x=88+(index%2)*470,y=470+Math.floor(index/2)*250;ctx.fillStyle='#241b35';ctx.fillRect(x,y,410,180);ctx.fillStyle='#bba0ef';ctx.font='28px Arial';ctx.fillText(item[0],x+28,y+52);ctx.fillStyle='#ffd36d';ctx.font='700 58px Arial';ctx.fillText(item[1]===null||item[1]===undefined?'Н/Д':String(item[1]),x+28,y+125);});
      ctx.fillStyle='#b4a9c5';ctx.font='24px Arial';ctx.fillText('Данные по сохранённым событиям. История неполная.',88,1110);ctx.fillText('FLAMEXBOT · Europe/Moscow',88,1170);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));if(!blob)throw new Error('Не удалось сформировать изображение');
      const file=new File([blob],'flamexbot-2026-recap.png',{type:'image/png'});
      if(navigator.canShare?.({files:[file]})&&navigator.share){
        await navigator.share({files:[file],title:'Мой год в FLAMEXBOT',text:'Мои итоги 2026 в FLAMEXBOT'});
      }else{
        const webApp=window.Telegram?.WebApp;
        const shareText='Мои итоги 2026 в FLAMEXBOT: '+String(data.messages_sent??'—')+' отправленных сообщений, '+String(data.active_days??'—')+' активных дней и '+String(data.daily_tasks_completed??'—')+' выполненных заданий. Посмотри свои итоги!';
        if(typeof webApp?.openTelegramLink==='function'){
          webApp.openTelegramLink('https://t.me/share/url?url='+encodeURIComponent('https://flamexbot.pages.dev')+'&text='+encodeURIComponent(shareText));
          const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=file.name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
          toast('Открылось меню Telegram. Карточка также сохранена.');
        }else{
          const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=file.name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
          toast('Карточка итогов сохранена.');
        }
      }
    }catch(error){if(error?.name!=='AbortError')toast(error?.message||'Не удалось поделиться итогами.');}
    finally{button.disabled=false;button.textContent='Поделиться итогами ↗';}
  });
}


async function renderStreaks(host) {
  const uid=state.session.user.id;
  const {data:streakRows,error}=await supabase.from('streaks').select('*')
    .or(`user_low.eq.${uid},user_high.eq.${uid}`)
    .order('current_days',{ascending:false});
  state.streaks=streakRows||[];
  state.streaks.sort((a,b)=>effectiveStreakDays(b)-effectiveStreakDays(a)||(Number(b.best_days)||0)-(Number(a.best_days)||0));
  const friendIds=[...new Set(state.streaks.map(row=>row.user_low===uid?row.user_high:row.user_low))];
  const {data:publicProfiles,error:profileError}=friendIds.length
    ?await supabase.rpc('flamexbot_public_profiles_by_ids',{p_profile_ids:friendIds})
    :{data:[],error:null};
  const profileMap=new Map((publicProfiles||[]).map(profile=>[profile.id,profile]));
  const activeStreakCount=state.streaks.filter(row=>effectiveStreakDays(row)>0).length;
  const bestStreak=Math.max(0,...state.streaks.map(row=>Number(row.best_days)||0));
  host.innerHTML=`<section class="streak-page-heading">
      <div class="streak-page-art-wrap">${featureIllustration('fire','Огонёк FLAMEXBOT','streak-page-art')}</div>
      <div class="streak-page-copy"><div class="eyebrow">DON'T BREAK THE CHAIN</div><h1>Огоньки</h1>
        <p class="muted">Огонёк продлевается, когда оба друга отправили хотя бы одно сообщение за день. Пропущенный полный день завершает серию, личный рекорд сохраняется.</p>
      </div>
    </section>
    <div class="streak-overview-grid"><div><small>ВСЕ ОГОНЬКИ</small><b>${state.streaks.length}</b></div><div><small>ГОРЯТ СЕЙЧАС</small><b>${activeStreakCount}</b></div><div><small>ЛИЧНЫЙ РЕКОРД</small><b>${bestStreak} дн.</b></div></div>
    <div class="streak-list large">${error?esc(error.message):state.streaks.length?state.streaks.map(row=>{
      const id=row.user_low===uid?row.user_high:row.user_low;
      const profile=profileMap.get(id);
      const days=effectiveStreakDays(row);
      const name=profile?.display_name||profile?.username||'Друг';
      const badges=profile?.show_badges===false?[]:(profile?.badge_codes||[]);
      const waiting=!row.last_activity_date;
      const status=days>0?'СЕРИЯ ГОРИТ':waiting?'ОЖИДАЕМ ПЕРВЫЙ ОБМЕН':'СЕРИЯ ПОГАСЛА';
      return `<div class="streak-card ${days>0?'streak-active':'streak-expired'}">
        <div class="streak-symbol streak-person-avatar">${avatar(profile?.avatar_url,name,'avatar-lg')}</div>
        <div class="streak-card-main"><div class="eyebrow">${status}</div>
          <h3>${esc(name)} ${titleMarkup(profile?.title_codes||[],true)} ${badgeMarkup(badges,true,false)} · ${days} ${days===1?'день':'дн.'}</h3>
          <p class="muted">Личный рекорд: ${row.best_days||0} дн. · ${row.last_activity_date?'Последний общий день: '+formatMskDate(row.last_activity_date):'Один из вас уже начал общение — нужен ответ друга'}</p>
        </div><div class="streak-days-badge">${days>0?'🔥 '+days:'—'}</div>
      </div>`;
    }).join(''):'<div class="empty-state">Огоньков пока нет. Добавь друга и начните переписываться каждый день.</div>'}</div>
    <button class="outline" data-go="friends">Найти друзей <b>→</b></button>
    ${profileError?'<p class="business-warning">Не удалось загрузить публичные профили участников.</p>':''}`;
}


async function renderProfile(host) {
  const p = state.profile || {}; const profileAvatar = p.avatar_url || p.telegram_photo_url;
  const {data:businessConnection,error:businessError}=await fetchBusinessConnectionForProfile(p);
  state.businessConnection = businessConnection || null;
  const businessConnected = Boolean(businessConnection?.is_enabled) && !businessError;
  const businessUnknown = Boolean(businessError);
  const rights = businessConnection?.rights || {};
  const grantedRights = Object.entries(rights).filter(([, value]) => value === true).map(([key]) => key);
  host.innerHTML = `<div class="page-heading"><div class="eyebrow">ТВОЙ АККАУНТ</div><h1>Профиль ${verifiedMarkMarkup((isFounderProfile(p)||state.profileBadges.includes('verified'))&&p.show_badges!==false)}</h1><div class="profile-badge-row">${badgeMarkup(state.profileBadges)}${titleMarkup(state.profileTitles)}</div><p class="muted">Управляй именем, оформлением, значками и подключением Telegram Business.</p></div>
    <form class="profile-card" id="profile-form">${avatar(profileAvatar,p.display_name||p.username,'avatar-xl')}
      <label>Отображаемое имя<input name="display_name" value="${esc(p.display_name || '')}" placeholder="Как тебя называть" maxlength="48"/></label>
      <label>Никнейм<input name="username" value="${esc(p.username || '')}" placeholder="Твой никнейм" maxlength="32" required/></label>
      <label>О себе<textarea name="bio" maxlength="180" placeholder="Расскажи немного о себе">${esc(p.bio || '')}</textarea></label>
      <label>Цветовая тема<select name="theme"><option value="orange" ${(p.theme||'orange')==='orange'?'selected':''}>Огненная</option><option value="blue" ${p.theme==='blue'?'selected':''}>Синяя</option><option value="green" ${p.theme==='green'?'selected':''}>Зелёная</option><option value="red" ${p.theme==='red'?'selected':''}>Красная</option><option value="violet" ${p.theme==='violet'?'selected':''}>Фиолетовая</option></select></label>
      <label>Ссылка на аватар<input name="avatar_url" type="url" value="${esc(p.avatar_url || '')}" placeholder="https://…"/></label>
      <label class="profile-privacy-toggle"><input name="show_public_profile" type="checkbox" ${p.show_public_profile!==false?'checked':''}/> Показывать профиль в каталоге FLAMEXBOT</label>
      <small class="muted profile-privacy-hint">При выключении твой профиль не будет появляться в общем каталоге и поиске новых друзей. Уже существующие друзья и участники активных заявок смогут видеть необходимую карточку.</small>
      <div class="profile-time-display">${p.show_profile_time === false ? 'Время в профиле выключено' : 'Сейчас: '+formatMskTime()+' · МСК'}</div>
      
      <div class="telegram-profile"><div><b>Telegram</b><small>${p.telegram_id ? (p.telegram_username ? '@' + esc(p.telegram_username) : 'Аккаунт привязан') : 'Не привязан'}</small></div><button class="outline small" type="button" data-telegram-link>${p.telegram_id ? 'Обновить связь' : 'Привязать Telegram'}</button></div>
      <button class="primary">Сохранить изменения <b>→</b></button>
    </form>
    <section class="business-card">
      <div class="business-card-head"><div><div class="eyebrow">ПОДКЛЮЧЕНИЕ TELEGRAM</div><h2>Telegram Business</h2><p class="muted">Подключи Telegram Business и выбери разрешения, с которыми FLAMEXBOT сможет работать в твоих диалогах.</p></div><span class="business-status ${businessConnected ? 'is-connected' : businessUnknown ? 'is-unknown' : ''}">${businessConnected ? 'Активен' : businessUnknown ? 'Не удалось проверить' : 'Неактивен'}</span></div>
      <div class="business-steps">
        <div><b>1.</b><span>В Telegram открой <strong>Настройки → Telegram Business → Чат-боты</strong>.</span></div>
        <div><b>2.</b><span>Добавь FLAMEXBOT и самостоятельно выбери, к каким диалогам и данным открыть доступ.</span></div>
      </div>
      <div class="business-connection-info">
        ${businessUnknown ? '<b>Telegram пока не подтвердил состояние подключения</b><small>Отображаемый сохранённый статус не считается актуальным. Нажми «Проверить подключение».</small>' : businessConnected ? `<b>Бот активен</b><small>Подключено: ${businessConnection.connected_at ? formatMskDateTime(businessConnection.connected_at,{day:'2-digit',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit'}) : 'дата не указана'}</small><small>Выдано разрешений: ${grantedRights.length}</small><div class="right-chips">${renderRightsChips(rights)}</div>` : '<b>Ожидаем подтверждения</b><small>После подтверждения подключения Telegram статус появится здесь автоматически.</small>'}
      </div>
      ${businessError ? '<p class="business-warning">Не удалось получить статус подключения. Проверь Telegram Business и попробуй ещё раз.</p>' : ''}
      <button class="outline small" type="button" id="refresh-business">↻ Проверить подключение</button>
      <p class="business-note">Разрешения можно проверить или отозвать в настройках Telegram Business.</p>
    </section>
    <section class="profile-security-card"><div class="profile-security-head"><div><div class="eyebrow">БЕЗОПАСНОСТЬ</div><h2>PIN-защита</h2><p class="muted">Блокировка Mini App при повторном входе на этом устройстве.</p></div><button type="button" class="security-toggle ${pinEnabledCache===true?'is-on':''}" id="profile-pin-toggle" aria-pressed="${pinEnabledCache===true}"><span></span></button></div><small id="profile-pin-status">${pinEnabledCache===true?'PIN-защита включена':'PIN-защита выключена'}</small></section>`;
  const pinToggle=document.querySelector('#profile-pin-toggle');
  pinToggle?.addEventListener('click',async()=>{const id=state.session.user.id,enabled=pinEnabledCache===true,status=document.querySelector('#profile-pin-status');if(enabled){const verifiedPin=await promptPinVerify(id,checkPin,'Введи текущий PIN');if(!verifiedPin){toast('PIN не подтверждён');return;}try{await removePin(verifiedPin);}catch{toast('PIN не подтверждён');return;}sessionStorage.removeItem(pinUnlockKey(id));pinToggle.classList.remove('is-on');pinToggle.setAttribute('aria-pressed','false');status.textContent='PIN-защита выключена';toast('PIN-защита отключена');return;}const res=await promptPinSetup();if(!res)return;if(res.mismatch){toast('PIN-коды не совпадают');return;}await setPin(id,res.pin);sessionStorage.setItem(pinUnlockKey(id),'1');pinToggle.classList.add('is-on');pinToggle.setAttribute('aria-pressed','true');status.textContent='PIN-защита включена';toast('🔒 PIN-защита включена');});
  document.querySelector('[data-telegram-link]').addEventListener('click', () => telegramAuthFlow({ linkCurrent: true }));
  document.querySelector('#refresh-business').addEventListener('click', async e => {
    const btn=e.currentTarget;btn.disabled=true;btn.textContent='Проверяем в Telegram…';
    try {
      const live=await checkLiveBusiness(supabase,state.session.user.id);
      if(!live.ok&&!live.cached)throw new Error(live.error||'Telegram временно недоступен');
      state.businessConnection={is_enabled:live.connected===true,rights:live.rights||{},connected_at:live.connected_at||null,updated_at:live.updated_at||new Date().toISOString()};
      toast(live.live?(live.connected?'✅ Telegram Business подключён':'Подключение отключено в Telegram'):'Показан сохранённый статус: Telegram временно недоступен');
    } catch(error) {
      const {data:cached, error:cacheError}=await supabase.from('flamexbot_business_connections').select('is_enabled,rights,connected_at,updated_at').eq('profile_id',state.session.user.id).maybeSingle();
      state.businessConnection=cached||null;
      if(!cacheError&&cached)toast((cached.is_enabled?'Подключение есть':'Подключение не найдено')+' · сохранённый статус, Telegram не ответил');
      else toast('Не удалось проверить Telegram Business: '+(error?.message||'ошибка'));
    } finally {
      btn.disabled=false;btn.textContent='↻ Проверить подключение';
      renderProfile(host);
    }
  });
  document.querySelector('#profile-form').addEventListener('submit', async e => {
    e.preventDefault(); const fd = new FormData(e.currentTarget);
    const { error } = await supabase.from('profiles').update({display_name:fd.get('display_name')||'Пользователь',username:fd.get('username'),bio:fd.get('bio')||'',avatar_url:fd.get('avatar_url') || null,show_public_profile:fd.get('show_public_profile')==='on',theme:fd.get('theme')||'orange'}).eq('id',state.session.user.id);
    if (error) toast(error.message); else { state.profile = {...p,display_name:fd.get('display_name')||'Пользователь',username:fd.get('username'),bio:fd.get('bio')||'',avatar_url:fd.get('avatar_url'),show_public_profile:fd.get('show_public_profile')==='on',theme:fd.get('theme')||'orange'}; applyTheme(state.profile.theme); updateHeaderProfile(); toast('Изменения профиля сохранены'); }
  });
}



function enhanceCollapsibleSections(root, definitions) {
  if (!root) return;
  for (const item of definitions) {
    const node = root.querySelector(item.selector);
    if (!node || node.dataset.fxCollapsible === 'true' || !node.parentElement) continue;
    const details = document.createElement('details');
    details.className = 'fx-collapsible';
    details.dataset.fxCollapsible = 'true';
    details.dataset.fxKey = item.key;
    const saved = localStorage.getItem('flamexbot:collapse:' + item.key);
    details.open = saved === null ? Boolean(item.open) : saved === 'open';
    const summary = document.createElement('summary');
    summary.textContent = item.title;
    const content = document.createElement('div');
    content.className = 'fx-collapsible-content';
    node.parentElement.insertBefore(details, node);
    details.append(summary, content);
    content.append(node);
    details.addEventListener('toggle', () => {
      localStorage.setItem('flamexbot:collapse:' + item.key, details.open ? 'open' : 'closed');
    });
  }
}

async function renderGroups(host) {
  host.innerHTML='<div class="empty-state">Загружаем подключённые группы…</div>';
  const { data, error } = await supabase.functions.invoke('flamexbot-group-manager', { body: { action: 'list' } });
  if (error || data?.error) {
    host.innerHTML='<section class="page-heading"><div class="eyebrow">FLAMEXBOT · GROUP CONTROL</div><h1>Группы</h1><p class="muted">Не удалось загрузить список групп. Проверь подключение Telegram и повтори попытку.</p></section><button class="outline" type="button" id="groups-refresh">Повторить</button>';
    host.querySelector('#groups-refresh')?.addEventListener('click',()=>renderGroups(host));
    return;
  }
  const groups = Array.isArray(data?.groups) ? data.groups : [];
  const selected = groups.find(group=>group.id===state.selectedManagedGroupId) || groups[0] || null;
  if (selected) state.selectedManagedGroupId=selected.id;
  const connectUrl='https://t.me/Flamexgame?startgroup=connect_group';
  const groupCard = group => '<button type="button" class="managed-group-choice '+(group.id===selected?.id?'selected':'')+'" data-managed-group="'+esc(group.id)+'"><span class="managed-group-avatar">♙</span><span class="managed-group-copy"><b>'+esc(group.title)+'</b><small>'+(group.username?'@'+esc(group.username)+' · ':'')+esc(group.member_count==null?'Участники недоступны':Number(group.member_count)+' участников')+'</small></span><i>'+(group.manageable?'●':'!')+'</i></button>';
  const detail = group => {
    if(!group) return '<div class="empty-state">Пока нет подключённых групп. Добавь FLAMEXBOT в свою группу администратором.</div>';
    const settings=group.settings||{};
    const moderation=settings.moderation||{};
    const welcome=settings.welcome||{};
    const goodbye=settings.goodbye||{};
    const raid=settings.raid_protection||{};
    const disabled=group.manageable?'':'disabled';
    return '<section class="managed-group-detail"><div class="managed-group-detail-head"><div><div class="eyebrow">GROUP CONTROL</div><h2>'+esc(group.title)+'</h2><p class="muted">'+(group.manageable?'Права администратора подтверждены через Telegram.':'Нет подтверждённых прав управления. Верни боту и аккаунту права администратора.')+'</p></div><div class="managed-group-head-actions"><span class="managed-group-status '+(group.manageable?'is-online':'is-warning')+'">'+(group.manageable?'Подключена':'Нет доступа')+'</span><button type="button" class="outline small" data-managed-group-remove="'+esc(group.id)+'">Удалить из панели</button></div></div>'+
      '<div class="managed-group-metrics"><div><b>'+(group.member_count==null?'—':Number(group.member_count).toLocaleString('ru-RU'))+'</b><small>Участники</small></div><div><b>'+Number(group.warnings_count||0)+'</b><small>Предупреждения</small></div><div><b>'+Number(group.active_restrictions||0)+'</b><small>Активные наказания</small></div></div>'+
      '<section class="managed-group-stats"><div class="section-heading"><h3>Статистика группы</h3><div class="button-row"><button type="button" class="outline small" data-group-stats-export>Экспорт CSV</button><button type="button" class="outline small" data-group-stats-refresh>Обновить</button></div></div><div id="managed-group-stats-content"><p class="muted">Загружаем статистику…</p></div></section>'+
      '<div class="managed-group-permissions"><span>Бот: '+esc(group.bot_status)+'</span><span>'+(group.bot_permissions?.can_delete_messages?'Удаление сообщений ✓':'Удаление сообщений ✕')+'</span><span>'+(group.bot_permissions?.can_restrict_members?'Ограничения ✓':'Ограничения ✕')+'</span></div>'+
      '<form id="managed-group-settings" data-group-id="'+esc(group.id)+'"><h3>Модерация</h3>'+
      '<label class="managed-setting-row"><span><b>Автомодерация</b><small>Включить правила фильтрации</small></span><input type="checkbox" name="mod_enabled" '+(moderation.enabled?'checked':'')+' '+disabled+'></label>'+
      '<label class="managed-setting-row"><span><b>Фильтр ссылок</b><small>Удалять сообщения с внешними ссылками</small></span><input type="checkbox" name="links" '+(moderation.links?'checked':'')+' '+disabled+'></label>'+
      '<label class="managed-setting-row"><span><b>Фильтр приглашений</b><small>Удалять ссылки-приглашения Telegram</small></span><input type="checkbox" name="invites" '+(moderation.invites?'checked':'')+' '+disabled+'></label>'+
      '<label class="managed-setting-row"><span><b>Антифлуд</b><small>Удалять серии частых и повторяющихся сообщений</small></span><input type="checkbox" name="anti_flood" '+(moderation.anti_flood?'checked':'')+' '+disabled+'></label>'+
      '<label class="managed-setting-row"><span><b>Защита от пересылок</b><small>Фильтровать пересланные сообщения</small></span><input type="checkbox" name="forwards" '+(moderation.forwards?'checked':'')+' '+disabled+'></label>'+
      '<h3>Защита от рейдов</h3>'+
      '<label class="managed-setting-row"><span><b>Автоматически ограничивать новых участников</b><small>Срабатывает при резком росте числа вступлений</small></span><input type="checkbox" name="raid_enabled" '+(raid.enabled?'checked':'')+' '+disabled+'></label>'+
      '<div class="managed-group-number-row"><label>Порог вступлений<input type="number" name="raid_join_threshold" min="2" max="100" value="'+Number(raid.join_threshold||8)+'" '+disabled+'></label><label>Окно, сек.<input type="number" name="raid_window_seconds" min="5" max="120" value="'+Number(raid.window_seconds||20)+'" '+disabled+'></label></div>'+
      '<h3>Автоматические сообщения</h3>'+
      '<label class="managed-setting-row"><span><b>Приветствие новых участников</b><small>Отправлять сообщение при вступлении</small></span><input type="checkbox" name="welcome_enabled" '+(welcome.enabled?'checked':'')+' '+disabled+'></label>'+
      '<label class="managed-group-text">Текст приветствия<textarea name="welcome_text" maxlength="1000" '+disabled+'>'+esc(welcome.text||'')+'</textarea></label>'+
      '<label class="managed-setting-row"><span><b>Сообщение при выходе</b><small>Отправлять сообщение при выходе участника</small></span><input type="checkbox" name="goodbye_enabled" '+(goodbye.enabled?'checked':'')+' '+disabled+'></label>'+
      '<label class="managed-group-text">Текст при выходе<textarea name="goodbye_text" maxlength="1000" '+disabled+'>'+esc(goodbye.text||'')+'</textarea></label>'+
      '<label class="managed-group-text">Запрещённые слова<textarea name="bad_words" maxlength="3000" placeholder="По одному слову на строку" '+disabled+'>'+esc((moderation.bad_words||[]).join('\n'))+'</textarea></label>'+
      '<div class="managed-group-number-row"><label>Предупреждений до мута<input type="number" name="warnings_before_mute" min="1" max="20" value="'+Number(moderation.warnings_before_mute||3)+'" '+disabled+'></label><label>До бана<input type="number" name="warnings_before_ban" min="1" max="30" value="'+Number(moderation.warnings_before_ban||4)+'" '+disabled+'></label><label>Срок предупреждения, ч<input type="number" name="warning_expiry_hours" min="1" max="8760" value="'+Number(moderation.warning_expiry_hours||168)+'" '+disabled+'></label></div>'+
      '<label class="managed-group-text">Правила группы<textarea name="rules_text" maxlength="4000" '+disabled+'>'+esc(settings.rules_text||'')+'</textarea></label>'+
      '<button class="primary" type="submit" '+disabled+'>Сохранить настройки</button></form>'+
      '<form id="managed-group-copy-settings" data-group-id="'+esc(group.id)+'"><h3>Копирование настроек</h3><p class="muted">Перенесёт правила модерации, приветствия, правила и автоматизации в другую подключённую группу, заменив её текущие настройки.</p><select name="target_group_id" required '+disabled+'>'+groups.filter(item=>item.id!==group.id).map(item=>'<option value="'+esc(item.id)+'">'+esc(item.title)+'</option>').join('')+'</select><button type="submit" class="outline small" '+(disabled||groups.length<2?'disabled':'')+'>Копировать в группу</button></form>'+
      '<section class="managed-group-automations"><h3>Автоматизация сообщений</h3><p class="muted">Автоответы по ключевым словам или на любое сообщение. Расписание указывается по UTC.</p><form id="managed-group-automation-form" data-group-id="'+esc(group.id)+'"><input name="name" maxlength="80" placeholder="Название правила" required '+disabled+'><select name="trigger_type" '+disabled+'><option value="keyword">По ключевым словам</option><option value="any">На любое сообщение</option></select><input name="keywords" maxlength="1200" placeholder="Ключевые слова через запятую" '+disabled+'><textarea name="reply_text" maxlength="4000" placeholder="Текст ответа. Переменные: {name}, {username}" required '+disabled+'></textarea><label class="managed-setting-row"><span><b>Ограничить время работы</b><small>Время UTC, включая переход через полночь</small></span><input type="checkbox" name="schedule_enabled" '+disabled+'></label><div class="managed-group-number-row"><label>С начала<input type="time" name="active_start" value="09:00" '+disabled+'></label><label>До<input type="time" name="active_end" value="18:00" '+disabled+'></label><label>Пауза, сек.<input type="number" name="cooldown_seconds" min="0" max="86400" value="60" '+disabled+'></label><label>Удалить ответ через, сек.<input type="number" name="delete_after_seconds" min="0" max="169200" value="0" '+disabled+'></label></div><small class="muted">0 — не удалять. Максимум 47 часов; удаляются только ответы FLAMEXBOT.</small><button class="outline small" type="submit" '+disabled+'>Добавить автоматизацию</button></form><div id="managed-group-automations-list">Загружаем правила…</div></section>'+
      '<section class="managed-group-events"><div class="section-heading"><h3>Журнал модерации</h3><button type="button" class="outline small" data-group-events-refresh>Обновить</button></div><div id="managed-group-events-list">Загружаем журнал…</div></section>'+
      '<section class="managed-group-members"><h3>Участники группы</h3><p class="muted">Поиск работает по участникам, чьи сообщения FLAMEXBOT уже видел. Telegram Bot API не предоставляет полный список всех участников.</p><form id="managed-group-member-search" data-group-id="'+esc(group.id)+'"><input name="query" placeholder="Имя, @username или Telegram ID" maxlength="80"><button class="outline small" type="submit">Найти</button></form><div id="managed-group-members-results"></div></section>'+
      '<form id="managed-group-punish" data-group-id="'+esc(group.id)+'"><h3>Выдать наказание</h3><input name="target_telegram_id" inputmode="numeric" placeholder="Telegram ID участника" required><select name="kind"><option value="mute">Мут</option><option value="ban">Бан</option></select><select name="duration_seconds"><option value="3600">1 час</option><option value="86400">24 часа</option><option value="604800">7 дней</option><option value="2592000">30 дней</option><option value="0">Навсегда (только бан)</option></select><input name="reason" maxlength="500" placeholder="Причина (необязательно)"><button class="outline small" type="submit" '+disabled+'>Применить наказание</button></form>'+
      '<form id="managed-group-exception" data-group-id="'+esc(group.id)+'"><h3>Исключение автомодерации</h3><input name="target_telegram_id" inputmode="numeric" placeholder="Telegram ID участника" required><select name="exception_type"><option value="all_moderation">Все правила автомодерации</option><option value="anti_flood">Антифлуд</option><option value="link_filter">Ссылки и приглашения</option><option value="word_filter">Запрещённые слова</option><option value="forward_filter">Пересылки</option></select><input name="reason" maxlength="300" placeholder="Причина (необязательно)"><button class="outline small" type="submit" '+disabled+'>Добавить исключение</button></form>'+
      '<section class="managed-group-restrictions"><h3>Исключения участников</h3><div id="managed-group-exceptions-list">Загружаем…</div></section>'+
      '<form id="managed-group-warn" data-group-id="'+esc(group.id)+'"><h3>Выдать предупреждение</h3><input name="target_telegram_id" inputmode="numeric" placeholder="Telegram ID участника" required><input name="reason" maxlength="500" minlength="2" placeholder="Причина предупреждения" required><select name="expires_in_hours"><option value="24">1 день</option><option value="168" selected>7 дней</option><option value="720">30 дней</option><option value="2160">90 дней</option></select><button class="outline small" type="submit" '+disabled+'>Выдать предупреждение</button></form>'+
      '<section class="managed-group-restrictions"><h3>Активные наказания</h3><div id="managed-group-restrictions-list">Загружаем…</div><h3>Предупреждения</h3><div id="managed-group-warnings-list"></div></section></section>';
  };
  host.innerHTML='<section class="page-heading"><div class="eyebrow">FLAMEXBOT · GROUP CONTROL</div><h1>Группы</h1><p class="muted">Подключай свои Telegram-группы и управляй настройками из одного места.</p><button class="primary managed-group-add" type="button" data-managed-group-add>＋ Добавить группу</button></section>'+
    '<div class="managed-groups-layout"><aside class="managed-group-list"><div class="section-heading"><h3>Мои группы</h3><span>'+groups.length+'</span></div>'+(groups.map(groupCard).join('')||'<p class="muted">Подключённых групп пока нет.</p>')+'</aside><div id="managed-group-panel">'+detail(selected)+'</div></div>'+
    '<section class="managed-group-connect-help"><b>Как подключить группу</b><ol><li>Нажми «Добавить группу» и выбери нужный чат.</li><li>Добавь FLAMEXBOT в группу и назначь администратором.</li><li>Убедись, что у бота есть права удалять сообщения и ограничивать участников для соответствующих функций.</li><li>Группа появится здесь автоматически, если Telegram-аккаунт администратора привязан к FLAMEXBOT.</li></ol></section>';
  enhanceCollapsibleSections(host, [
    {selector:'.managed-group-stats',key:'group-stats',title:'Статистика группы'},
    {selector:'#managed-group-copy-settings',key:'group-copy',title:'Копирование настроек'},
    {selector:'.managed-group-automations',key:'group-automations',title:'Автоматизация сообщений'},
    {selector:'.managed-group-events',key:'group-events',title:'Журнал модерации'},
    {selector:'.managed-group-members',key:'group-members',title:'Участники группы'},
    {selector:'#managed-group-punish',key:'group-punish',title:'Выдать наказание'},
    {selector:'#managed-group-exception',key:'group-exception',title:'Исключения автомодерации'},
    {selector:'.managed-group-restrictions',key:'group-restrictions',title:'Наказания и исключения'},
    {selector:'#managed-group-warn',key:'group-warn',title:'Выдать предупреждение'}
  ]);
  const callGroup=async body=>{
    const {data,error}=await supabase.functions.invoke('flamexbot-group-manager',{body});
    if(error||data?.error)throw new Error(data?.message||data?.error||error?.message||'Не удалось выполнить действие.');
    return data;
  };
  const loadGroupAutomations=async groupId=>{
    const root=host.querySelector('#managed-group-automations-list');if(!root)return;
    try{
      const data=await callGroup({action:'list_automations',group_id:groupId});
      root.innerHTML=(data.rules||[]).map(rule=>'<article class="assistant-rule-card"><div><b>'+esc(rule.name)+'</b><small>'+(rule.trigger_type==='any'?'Любое сообщение':'Ключи: '+esc((rule.keywords||[]).join(', ')))+' · Пауза '+Number(rule.cooldown_seconds||0)+' сек. · '+(Number(rule.delete_after_seconds||0)>0?'Удаление через '+Number(rule.delete_after_seconds)+' сек. · ':'')+(rule.schedule_enabled?esc(String(rule.active_start).slice(0,5))+'–'+esc(String(rule.active_end).slice(0,5))+' UTC':'Всегда')+'</small><p>'+esc(rule.reply_text)+'</p></div><div class="assistant-rule-actions"><label><input type="checkbox" data-group-automation-toggle="'+esc(rule.id)+'" '+(rule.enabled?'checked':'')+'> Вкл.</label><button type="button" class="outline small" data-group-automation-delete="'+esc(rule.id)+'">Удалить</button></div></article>').join('')||'<p class="muted">Автоматизаций пока нет.</p>';
    }catch(error){root.textContent=error.message||'Не удалось загрузить автоматизации.';}
  };
  const loadGroupExceptions=async groupId=>{
    const root=host.querySelector('#managed-group-exceptions-list');if(!root)return;
    try{
      const data=await callGroup({action:'list_exceptions',group_id:groupId});
      const labels={all_moderation:'Все правила автомодерации',anti_flood:'Антифлуд',link_filter:'Ссылки и приглашения',word_filter:'Запрещённые слова',forward_filter:'Пересылки'};
      root.innerHTML=(data.exceptions||[]).map(item=>'<div class="managed-group-event"><span><b>'+esc(item.telegram_user_id)+' · '+esc(labels[item.exception_type]||item.exception_type)+'</b><small>'+esc(item.reason||'Причина не указана')+' · '+esc(formatMskDateTime(item.created_at))+'</small></span><button type="button" class="outline small" data-group-exception-remove="'+Number(item.id)+'">Удалить</button></div>').join('')||'<p class="muted">Исключений пока нет.</p>';
    }catch(error){root.textContent=error.message||'Не удалось загрузить исключения.';}
  };
  const loadGroupModeration=async groupId=>{
    const root=host.querySelector('#managed-group-restrictions-list');if(!root)return;
    try{
      const data=await callGroup({action:'list_moderation',group_id:groupId});
      root.innerHTML=(data.restrictions||[]).map(item=>'<div class="managed-group-event"><span><b>'+esc(item.restriction_type==='ban'?'Бан':'Мут')+' · '+esc(item.telegram_user_id)+'</b><small>'+esc(item.reason||'Причина не указана')+' · '+(item.ends_at?esc(formatMskDateTime(item.ends_at)):'Без срока')+'</small></span><button type="button" class="outline small" data-group-revoke="'+Number(item.id)+'">Снять</button></div>').join('')||'<p class="muted">Активных наказаний нет.</p>';
      const warningsRoot=host.querySelector('#managed-group-warnings-list');
      if(warningsRoot)warningsRoot.innerHTML=(data.warnings||[]).slice(0,30).map(item=>'<div class="managed-group-event"><span><b>'+esc(item.telegram_user_id)+'</b><small>'+esc(item.reason)+' · '+esc(formatMskDateTime(item.created_at))+(item.expires_at?' · до '+esc(formatMskDateTime(item.expires_at)):'')+'</small></span><button type="button" class="outline small" data-group-warning-revoke="'+Number(item.id)+'">Снять</button></div>').join('')||'<p class="muted">Предупреждений пока нет.</p>';
    }catch(error){root.textContent=error.message||'Не удалось загрузить наказания.';}
  };
  const loadGroupModerationEvents=async(groupId,offset=0)=>{
    const root=host.querySelector('#managed-group-events-list');if(!root)return;
    root.innerHTML='<p class="muted">Загружаем журнал…</p>';
    try{
      const data=await callGroup({action:'list_moderation_events',group_id:groupId,offset,limit:25});
      const labels={group_connected:'Группа подключена',bot_reconnected:'Бот переподключён',bot_permissions_lost:'Права бота изменились',settings_updated:'Настройки обновлены',member_punished:'Участник наказан',member_banned:'Участник заблокирован',member_muted:'Выдан мут',member_warned:'Выдано предупреждение',warning_revoked:'Предупреждение снято',restriction_revoked:'Наказание снято',raid_protection_triggered:'Сработала защита от рейда',member_join_batch:'Новые участники'};
      const events=data.events||[];
      host.__moderationEventPage={groupId,offset,limit:data.limit||25,total:data.total||0,hasMore:data.has_more===true};
      root.innerHTML=events.map(item=>'<div class="managed-group-event"><span><b>'+esc(labels[item.event_type]||'Событие группы')+'</b><small>'+esc(formatMskDateTime(item.created_at))+(item.target_telegram_id?' · ID '+esc(item.target_telegram_id):'')+(item.actor_telegram_id?' · модератор '+esc(item.actor_telegram_id):'')+(item.details?.reason?' · '+esc(item.details.reason):'')+'</small></span></div>').join('')||'<p class="muted">Записей пока нет.</p>';
      root.insertAdjacentHTML('beforeend','<div class="managed-group-pagination"><small class="muted">Показано '+(data.total?offset+1:0)+'–'+(offset+events.length)+' из '+Number(data.total||0)+'</small><div><button type="button" class="outline small" data-group-events-page="prev" '+(offset<=0?'disabled':'')+'>Назад</button><button type="button" class="outline small" data-group-events-page="next" '+(!data.has_more?'disabled':'')+'>Далее</button></div></div>');
    }catch(error){root.textContent=error.message||'Не удалось загрузить журнал.';}
  };
  const loadGroupStats=async groupId=>{
    const root=host.querySelector('#managed-group-stats-content');if(!root)return;
    root.innerHTML='<p class="muted">Обновляем статистику…</p>';
    try{
      const data=await callGroup({action:'group_stats',group_id:groupId});
      const stats=data.stats||{};
      const breakdown=Object.entries(stats.event_breakdown_7d||{}).sort((a,b)=>Number(b[1])-Number(a[1]));
      root.innerHTML='<div class="managed-group-metrics"><div><b>'+Number(stats.observed_members||0).toLocaleString('ru-RU')+'</b><small>Замечено участников</small></div><div><b>'+Number(stats.active_members_7d||0).toLocaleString('ru-RU')+'</b><small>Активны за 7 дней</small></div><div><b>'+Number(stats.new_members_7d||0).toLocaleString('ru-RU')+'</b><small>Новых за 7 дней</small></div><div><b>'+Number(stats.total_messages||0).toLocaleString('ru-RU')+'</b><small>Сообщений участников*</small></div><div><b>'+Number(stats.events_7d||0).toLocaleString('ru-RU')+'</b><small>События за 7 дней</small></div><div><b>'+Number(stats.active_restrictions||0).toLocaleString('ru-RU')+'</b><small>Активные наказания</small></div></div>'+
        '<p class="muted">* Счётчик сообщений ведётся с момента подключения сбора статистики и только для замеченных участников.</p>'+
        '<h4>Модерация за 7 дней</h4><div class="managed-group-metrics"><div><b>'+Number(stats.warnings_7d||0)+'</b><small>Предупреждения</small></div><div><b>'+Number(stats.mutes_7d||0)+'</b><small>Муты</small></div><div><b>'+Number(stats.bans_7d||0)+'</b><small>Баны</small></div></div>'+
        '<h4>Самые активные участники</h4>'+((stats.top_members||[]).map((member,index)=>'<div class="managed-group-event"><span><b>'+String(index+1)+'. '+esc([member.first_name,member.last_name].filter(Boolean).join(' ')||member.username||member.telegram_user_id)+'</b><small>'+(member.username?'@'+esc(member.username)+' · ':'')+Number(member.message_count||0).toLocaleString('ru-RU')+' сообщений</small></span><small>'+esc(formatMskDateTime(member.last_seen_at))+'</small></div>').join('')||'<p class="muted">Пока недостаточно данных об активности.</p>')+
        '<h4>Типы событий за 7 дней</h4>'+ (breakdown.map(([type,count])=>'<div class="managed-group-event"><b>'+esc(({member_banned:'Баны',member_muted:'Муты',restriction_revoked:'Снятия ограничений',raid_protection_triggered:'Защита от рейда',member_join_batch:'Вступления',settings_updated:'Изменения настроек'}[type]||type))+'</b><small>'+Number(count).toLocaleString('ru-RU')+'</small></div>').join('')||'<p class="muted">Событий пока нет.</p>')+
        '<h4>Последние действия</h4>'+((stats.recent_events||[]).map(item=>'<div class="managed-group-event"><span><b>'+esc(({member_banned:'Бан',member_muted:'Мут',restriction_revoked:'Снятие наказания',raid_protection_triggered:'Защита от рейда',member_join_batch:'Вступление участников',settings_updated:'Настройки обновлены'}[item.event_type]||'Событие группы'))+'</b><small>'+(item.target_telegram_id?'Участник ID '+esc(item.target_telegram_id)+' · ':'')+esc(formatMskDateTime(item.created_at))+'</small></span></div>').join('')||'<p class="muted">История пока пуста.</p>');
    }catch(error){root.textContent=error.message||'Не удалось загрузить статистику.';}
  };
  const loadGroupMembers=async(groupId,search='',offset=0)=>{
    const root=host.querySelector('#managed-group-members-results');if(!root)return;
    host.__memberDirectory={groupId,search,offset,limit:25,total:0};
    root.innerHTML='<p class="muted">Загружаем участников…</p>';
    try{
      const data=await callGroup({action:'list_members',group_id:groupId,search,offset,limit:25});
      const directory=host.__memberDirectory||{};
      directory.total=Number(data.total||0);directory.offset=Number(data.offset||0);directory.hasMore=Boolean(data.has_more);
      host.__memberDirectory=directory;
      const rows=(data.members||[]).map(member=>'<div class="managed-group-event"><span><b>'+esc([member.first_name,member.last_name].filter(Boolean).join(' ')||member.username||member.telegram_user_id)+'</b><small>'+(member.username?'@'+esc(member.username)+' · ':'')+'ID '+esc(member.telegram_user_id)+' · '+Number(member.message_count||0).toLocaleString('ru-RU')+' сообщений · Был(а): '+esc(formatMskDateTime(member.last_seen_at))+'</small></span><button type="button" class="outline small" data-group-target="'+esc(member.telegram_user_id)+'">Выбрать</button></div>').join('');
      const from=directory.total?directory.offset+1:0,to=directory.offset+(data.members||[]).length;
      root.innerHTML=(rows||'<p class="muted">Совпадений нет среди замеченных участников.</p>')+
        '<div class="managed-group-pagination"><small class="muted">Показано '+from+'–'+to+' из '+directory.total+'</small><div><button type="button" class="outline small" data-group-members-page="prev" '+(directory.offset<=0?'disabled':'')+'>Назад</button><button type="button" class="outline small" data-group-members-page="next" '+(!directory.hasMore?'disabled':'')+'>Далее</button></div></div>';
    }catch(error){root.textContent=error.message||'Не удалось загрузить участников.';}
  };
  host.__managedGroups=groups;
  host.__managedGroupDetail=detail;
  host.__loadGroupModeration=loadGroupModeration;
  host.__loadGroupModerationEvents=loadGroupModerationEvents;
  host.__loadGroupStats=loadGroupStats;
  if(selected){loadGroupModeration(selected.id);loadGroupExceptions(selected.id);loadGroupModerationEvents(selected.id);loadGroupAutomations(selected.id);loadGroupStats(selected.id);}
  if(host.dataset.groupHandlersBound!=='true'){
    host.dataset.groupHandlersBound='true';
    host.addEventListener('click',async event=>{
      const removeGroup=event.target.closest('[data-managed-group-remove]');
      if(removeGroup){
        if(!confirm('Убрать эту группу из панели управления? Бот останется в самой Telegram-группе.'))return;
        removeGroup.disabled=true;
        try{
          await callGroup({action:'remove_group',group_id:removeGroup.dataset.managedGroupRemove});
          state.selectedManagedGroupId=null;toast('Группа удалена из панели.');await renderGroups(host);
        }catch(error){toast(error.message||'Не удалось удалить группу.');removeGroup.disabled=false;}
        return;
      }
      const addGroup=event.target.closest('[data-managed-group-add]');
      if(addGroup){
        const webApp=window.Telegram?.WebApp;
        if(typeof webApp?.openTelegramLink==='function')webApp.openTelegramLink(connectUrl);
        else toast('Открой Mini App в Telegram, чтобы добавить группу.');
        return;
      }
      const button=event.target.closest('[data-managed-group]');
      if(!button||!host.contains(button))return;
      state.selectedManagedGroupId=button.dataset.managedGroup;
      const group=(host.__managedGroups||[]).find(item=>item.id===state.selectedManagedGroupId);
      host.querySelectorAll('[data-managed-group]').forEach(item=>item.classList.toggle('selected',item===button));
      const panel=host.querySelector('#managed-group-panel');if(panel)panel.innerHTML=host.__managedGroupDetail?.(group)||'';
      if(group){host.__loadGroupModeration?.(group.id);host.__loadGroupModerationEvents?.(group.id);loadGroupAutomations(group.id);host.__loadGroupStats?.(group.id);}
    });
    host.addEventListener('submit',async event=>{
      const form=event.target;
      if(form.id==='managed-group-settings'){
        event.preventDefault();
        const button=form.querySelector('button[type="submit"]');if(button){button.disabled=true;button.textContent='Сохраняем…';}
        const fd=new FormData(form);
        const settings={
          moderation:{enabled:fd.has('mod_enabled'),links:fd.has('links'),invites:fd.has('invites'),anti_flood:fd.has('anti_flood'),forwards:fd.has('forwards'),bad_words:String(fd.get('bad_words')||'').split('\n').map(x=>x.trim()).filter(Boolean),warnings_before_mute:Number(fd.get('warnings_before_mute')||3),warnings_before_ban:Number(fd.get('warnings_before_ban')||4),warning_expiry_hours:Number(fd.get('warning_expiry_hours')||168)},
          welcome:{enabled:fd.has('welcome_enabled'),text:String(fd.get('welcome_text')||'')},
          goodbye:{enabled:fd.has('goodbye_enabled'),text:String(fd.get('goodbye_text')||'')},
          rules_text:String(fd.get('rules_text')||''),
          raid_protection:{enabled:fd.has('raid_enabled'),join_threshold:Number(fd.get('raid_join_threshold')||8),window_seconds:Number(fd.get('raid_window_seconds')||20)}
        };
        try{await callGroup({action:'update_settings',group_id:form.dataset.groupId,settings});toast('Настройки группы сохранены.');await renderGroups(host);}
        catch(error){toast(error?.message||'Не удалось сохранить настройки.');if(button){button.disabled=false;button.textContent='Сохранить настройки';}}
      }else if(form.id==='managed-group-copy-settings'){
        event.preventDefault();const fd=new FormData(form),target=String(fd.get('target_group_id')||'');
        if(!target){toast('Нет другой подключённой группы.');return;}
        if(!confirm('Текущие настройки и автоматизации целевой группы будут заменены. Продолжить?'))return;
        const button=form.querySelector('button[type="submit"]');button.disabled=true;
        try{await callGroup({action:'copy_settings',source_group_id:form.dataset.groupId,target_group_id:target});toast('Настройки и автоматизации скопированы.');await renderGroups(host);}
        catch(error){toast(error.message||'Не удалось скопировать настройки.');}
        finally{button.disabled=false;}
      }else if(form.id==='managed-group-automation-form'){
        event.preventDefault();const fd=new FormData(form),button=form.querySelector('button[type="submit"]');button.disabled=true;
        try{
          await callGroup({action:'save_automation',group_id:form.dataset.groupId,rule:{name:String(fd.get('name')||''),trigger_type:String(fd.get('trigger_type')||'keyword'),keywords:String(fd.get('keywords')||'').split(',').map(x=>x.trim()).filter(Boolean),target_telegram_ids:String(fd.get('target_telegram_ids')||'').split(',').map(x=>x.trim()).filter(Boolean),reply_text:String(fd.get('reply_text')||''),schedule_enabled:fd.has('schedule_enabled'),active_start:String(fd.get('active_start')||''),active_end:String(fd.get('active_end')||''),cooldown_seconds:Number(fd.get('cooldown_seconds')||60),delete_after_seconds:Number(fd.get('delete_after_seconds')||0)}});
          toast('Автоматизация добавлена.');form.reset();await loadGroupAutomations(form.dataset.groupId);
        }catch(error){toast(error.message||'Не удалось сохранить автоматизацию.');}
        finally{button.disabled=false;}
      }else if(form.id==='managed-group-member-search'){
        event.preventDefault();const fd=new FormData(form);
        await loadGroupMembers(form.dataset.groupId,String(fd.get('query')||'').trim(),0);
      }else if(form.id==='managed-group-punish'){
        event.preventDefault();const fd=new FormData(form),button=form.querySelector('button[type="submit"]');button.disabled=true;
        try{
          await callGroup({action:'moderation_action',group_id:form.dataset.groupId,target_telegram_id:String(fd.get('target_telegram_id')||''),kind:String(fd.get('kind')||'mute'),duration_seconds:Number(fd.get('duration_seconds')||0),reason:String(fd.get('reason')||'')});
          toast('Наказание применено через Telegram.');form.reset();await loadGroupModeration(form.dataset.groupId);await loadGroupModerationEvents(form.dataset.groupId);
        }catch(error){toast(error.message||'Не удалось применить наказание.');}
        finally{button.disabled=false;}
      }else if(form.id==='managed-group-exception'){
        event.preventDefault();const fd=new FormData(form),button=form.querySelector('button[type="submit"]');button.disabled=true;
        try{await callGroup({action:'add_exception',group_id:form.dataset.groupId,target_telegram_id:String(fd.get('target_telegram_id')||''),exception_type:String(fd.get('exception_type')||'all_moderation'),reason:String(fd.get('reason')||'')});form.reset();toast('Исключение добавлено.');await loadGroupExceptions(form.dataset.groupId);await loadGroupModerationEvents(form.dataset.groupId);}
        catch(error){toast(error.message||'Не удалось добавить исключение.');}finally{button.disabled=false;}
      }else if(form.id==='managed-group-warn'){
        event.preventDefault();const fd=new FormData(form),button=form.querySelector('button[type="submit"]');button.disabled=true;
        try{
          await callGroup({action:'issue_warning',group_id:form.dataset.groupId,target_telegram_id:String(fd.get('target_telegram_id')||''),reason:String(fd.get('reason')||''),expires_in_hours:Number(fd.get('expires_in_hours')||168)});
          toast('Предупреждение выдано.');form.reset();await loadGroupModeration(form.dataset.groupId);await loadGroupModerationEvents(form.dataset.groupId);
        }catch(error){toast(error.message||'Не удалось выдать предупреждение.');}
        finally{button.disabled=false;}
      }
    });
    host.addEventListener('click',async event=>{
      const memberPage=event.target.closest('[data-group-members-page]');
      if(memberPage){
        const directory=host.__memberDirectory||{};
        if(memberPage.disabled)return;
        const nextOffset=memberPage.dataset.groupMembersPage==='next'?directory.offset+directory.limit:Math.max(0,directory.offset-directory.limit);
        await loadGroupMembers(directory.groupId,directory.search,nextOffset);
        return;
      }
      const exceptionRemove=event.target.closest('[data-group-exception-remove]');
      if(exceptionRemove){if(!confirm('Удалить исключение для участника?'))return;try{await callGroup({action:'remove_exception',group_id:state.selectedManagedGroupId,exception_id:Number(exceptionRemove.dataset.groupExceptionRemove)});toast('Исключение удалено.');await loadGroupExceptions(state.selectedManagedGroupId);await loadGroupModerationEvents(state.selectedManagedGroupId);}catch(error){toast(error.message||'Не удалось удалить исключение.');}return;}
      const warningRevoke=event.target.closest('[data-group-warning-revoke]');
      if(warningRevoke){if(!confirm('Снять это предупреждение?'))return;try{await callGroup({action:'revoke_warning',group_id:state.selectedManagedGroupId,warning_id:Number(warningRevoke.dataset.groupWarningRevoke)});toast('Предупреждение снято.');await loadGroupModeration(state.selectedManagedGroupId);await loadGroupModerationEvents(state.selectedManagedGroupId);}catch(error){toast(error.message||'Не удалось снять предупреждение.');}return;}
      const eventsPage=event.target.closest('[data-group-events-page]');
      if(eventsPage){const page=host.__moderationEventPage||{};if(eventsPage.disabled)return;const nextOffset=eventsPage.dataset.groupEventsPage==='next'?page.offset+page.limit:Math.max(0,page.offset-page.limit);await loadGroupModerationEvents(page.groupId,nextOffset);return;}
      const eventsRefresh=event.target.closest('[data-group-events-refresh]');
      if(eventsRefresh){await loadGroupModerationEvents(state.selectedManagedGroupId);return;}
      const statsExport=event.target.closest('[data-group-stats-export]');
      if(statsExport){
        if(!state.selectedManagedGroupId)return;
        statsExport.disabled=true;
        try{
          const data=await callGroup({action:'group_export',group_id:state.selectedManagedGroupId});
          const columns=['Раздел','Показатель','Значение','Имя','Фамилия','Username','Telegram ID','Сообщения','Первое появление','Последняя активность','Тип события','ID автора','ID участника','Дата события','Детали'];
          const rows=[columns];
          Object.entries(data.stats||{}).forEach(([key,value])=>{
            if(value===null||typeof value==='object')return;
            rows.push(['Сводка',key,String(value),'','','','','','','','','','','','']);
          });
          (data.members||[]).forEach(member=>rows.push([
            'Участник','','',member.first_name||'',member.last_name||'',member.username||'',member.telegram_user_id||'',
            member.message_count||0,member.first_seen_at||'',member.last_seen_at||'','','','','',''
          ]));
          (data.events||[]).forEach(item=>rows.push([
            'Событие','','','','','','','','','',item.event_type||'',item.actor_telegram_id||'',item.target_telegram_id||'',
            item.created_at||'',JSON.stringify(item.details||{})
          ]));
          const cell=value=>{
            let text=String(value??'');
            if(/^[=+\-@\t\r]/.test(text))text="'"+text;
            return '"'+text.replace(/"/g,'""')+'"';
          };
          const csv='\ufeff'+rows.map(row=>row.map(cell).join(';')).join('\r\n');
          const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
          const anchor=document.createElement('a');anchor.href=url;
          anchor.download='flamexbot-group-'+state.selectedManagedGroupId+'-'+new Date().toISOString().slice(0,10)+'.csv';
          document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
          const limits=data.limits||{};
          toast('Экспорт готов: '+(data.members||[]).length+' участников, '+(data.events||[]).length+' событий за 90 дней.'+
            (limits.members_truncated||limits.events_truncated?' Данные ограничены первыми 5000 строками каждого раздела.':''));
        }catch(error){toast(error.message||'Не удалось экспортировать статистику.');}
        finally{statsExport.disabled=false;}
        return;
      }
      const statsRefresh=event.target.closest('[data-group-stats-refresh]');
      if(statsRefresh){await loadGroupStats(state.selectedManagedGroupId);return;}
      const automationToggle=event.target.closest('[data-group-automation-toggle]');
      if(automationToggle){try{await callGroup({action:'toggle_automation',group_id:state.selectedManagedGroupId,id:automationToggle.dataset.groupAutomationToggle,enabled:automationToggle.checked});await loadGroupAutomations(state.selectedManagedGroupId);}catch(error){automationToggle.checked=!automationToggle.checked;toast(error.message||'Не удалось изменить правило.');}return;}
      const automationDelete=event.target.closest('[data-group-automation-delete]');
      if(automationDelete){if(!confirm('Удалить эту автоматизацию?'))return;try{await callGroup({action:'delete_automation',group_id:state.selectedManagedGroupId,id:automationDelete.dataset.groupAutomationDelete});await loadGroupAutomations(state.selectedManagedGroupId);toast('Автоматизация удалена.');}catch(error){toast(error.message||'Не удалось удалить правило.');}return;}
      const target=event.target.closest('[data-group-target]');
      if(target){const form=host.querySelector('#managed-group-punish input[name="target_telegram_id"]');if(form)form.value=target.dataset.groupTarget;return;}
      const revoke=event.target.closest('[data-group-revoke]');
      if(revoke){try{await callGroup({action:'revoke_restriction',group_id:state.selectedManagedGroupId,restriction_id:Number(revoke.dataset.groupRevoke)});toast('Наказание снято.');await loadGroupModeration(state.selectedManagedGroupId);}catch(error){toast(error.message||'Не удалось снять наказание.');}return;}
    });
  }
}

async function renderMySupport(host) {
  host.innerHTML='<section class="page-heading"><div class="eyebrow">FLAMEXBOT · SUPPORT</div><h1>Мои обращения</h1><p class="muted">История обращений, ответы специалистов и текущий статус.</p></section>'+
    '<div class="my-support-toolbar"><input id="my-support-search" type="search" maxlength="80" placeholder="Найти по номеру или теме"><select id="my-support-filter"><option value="">Все обращения</option><option value="open">Открытые</option><option value="in_progress">В работе</option><option value="waiting_user">Ожидают ответа</option><option value="resolved">Решённые</option><option value="closed">Закрытые</option></select><button class="outline small" id="my-support-refresh" type="button">Обновить</button><button class="primary small" id="my-support-new" type="button">Новое обращение</button></div>'+
    '<div class="my-support-layout"><aside class="my-support-list" id="my-support-list"><div class="empty-state">Загружаем обращения…</div></aside><section class="my-support-detail" id="my-support-detail"><div class="empty-state">Выбери обращение, чтобы открыть переписку.</div></section></div>';
  enhanceCollapsibleSections(host, [
    {selector:'#my-support-list',key:'support-history',title:'История обращений',open:true}
  ]);
  const call=async body=>{
    const {data,error}=await supabase.functions.invoke('flamexbot-support',{body});
    if(error||data?.error)throw new Error(data?.message||data?.error||error?.message||'Не удалось выполнить действие');
    return data;
  };
  const labels={open:'Открыто',in_progress:'В работе',waiting_user:'Ожидает ответа',resolved:'Решено',closed:'Закрыто'};
  let tickets=[],selectedId=null;
  const listRoot=host.querySelector('#my-support-list');
  const detailRoot=host.querySelector('#my-support-detail');
  const renderList=()=>{
    listRoot.innerHTML=tickets.map(ticket=>'<button type="button" class="my-support-ticket '+(ticket.id===selectedId?'selected':'')+'" data-my-support-ticket="'+esc(ticket.id)+'"><span><b>#'+Number(ticket.ticket_number)+' · '+esc(ticket.subject)+'</b><small>'+esc(ticket.category)+' · '+esc(formatMskDateTime(ticket.updated_at))+' · '+esc(({normal:'Обычный',high:'Повышенный',critical:'Критический'}[ticket.priority]||'Обычный'))+'</small></span><i class="support-status-pill">'+esc(labels[ticket.status]||ticket.status)+'</i></button>').join('')||'<div class="empty-state">Обращений пока нет. Создай первое через Telegram-бота.</div>';
  };
  const loadDetail=async id=>{
    selectedId=id;
    detailRoot.innerHTML='<div class="empty-state">Загружаем переписку…</div>';
    const data=await call({action:'my_detail',ticket_id:id});
    const ticket=data.ticket,messages=data.messages||[];
    const attachments=message=>(message.attachments||[]).map((file,index)=>'<button type="button" class="my-support-attachment" data-my-support-attachment="'+esc(message.id)+'" data-attachment-index="'+index+'">📎 '+esc(file.file_name||(file.type==='photo'?'Скриншот':'Вложение'))+'</button>').join('');
    detailRoot.innerHTML='<header class="my-support-detail-head"><div><div class="eyebrow">ОБРАЩЕНИЕ #'+Number(ticket.ticket_number)+'</div><h2>'+esc(ticket.subject)+'</h2><p>'+esc(ticket.category)+' · создано '+esc(formatMskDateTime(ticket.created_at))+'</p></div><span class="support-status-pill">'+esc(labels[ticket.status]||ticket.status)+'</span></header>'+
      '<div class="my-support-thread">'+messages.map(message=>'<article class="my-support-message '+(['owner','agent'].includes(message.author_role)?'staff':'user')+'"><small>'+esc(({owner:'Владелец',agent:'Техподдержка',user:'Вы',system:'Система'}[message.author_role]||'Сообщение'))+' · '+esc(formatMskDateTime(message.created_at))+'</small><p>'+esc(message.message_text||'')+'</p>'+attachments(message)+'</article>').join('')+'</div>'+
      (['closed','resolved'].includes(ticket.status)?(ticket.rating?'<div class="my-support-rating"><b>Оценка поддержки: '+Number(ticket.rating)+'/5</b>'+(ticket.rating_comment?'<p>'+esc(ticket.rating_comment)+'</p>':'')+'</div>':'<form id="my-support-rating" data-ticket-id="'+esc(ticket.id)+'"><label>Оцени решение<select name="rating"><option value="5">5 — Отлично</option><option value="4">4 — Хорошо</option><option value="3">3 — Нормально</option><option value="2">2 — Плохо</option><option value="1">1 — Очень плохо</option></select></label><textarea name="comment" rows="2" maxlength="500" placeholder="Комментарий (необязательно)"></textarea><button class="outline" type="submit">Отправить оценку</button></form>')+'<div class="my-support-closed"><p>Обращение '+(ticket.status==='closed'?'закрыто':'отмечено как решённое')+'. Если проблема осталась, его можно открыть повторно.</p><button class="outline" type="button" id="my-support-reopen" data-ticket-id="'+esc(ticket.id)+'">Открыть повторно</button></div>':'<form id="my-support-reply" data-ticket-id="'+esc(ticket.id)+'"><textarea name="content" rows="3" maxlength="10000" placeholder="Напиши дополнительное сообщение по этому обращению…" required></textarea><button class="primary" type="submit">Отправить сообщение</button></form>');
    renderList();
  };
  const loadList=async()=>{
    listRoot.innerHTML='<div class="empty-state">Обновляем список…</div>';
    const data=await call({action:'my_list',search:host.querySelector('#my-support-search').value||'',status:host.querySelector('#my-support-filter').value||'',limit:50});
    tickets=data.tickets||[];
    if(selectedId&&tickets.some(item=>item.id===selectedId))await loadDetail(selectedId);
    else if(tickets.length)await loadDetail(tickets[0].id);
    else{selectedId=null;detailRoot.innerHTML='<div class="empty-state">По этому фильтру обращений нет.</div>';}
    renderList();
  };
  if(host.dataset.mySupportBound!=='true'){
    host.dataset.mySupportBound='true';
    host.addEventListener('click',async event=>{
      const choice=event.target.closest('[data-my-support-ticket]');
      if(choice){try{await loadDetail(choice.dataset.mySupportTicket);}catch(error){toast(error.message||'Не удалось открыть обращение.');}return;}
      if(event.target.closest('#my-support-refresh')){try{await loadList();toast('Список обновлён.');}catch(error){toast(error.message||'Не удалось обновить список.');}return;}
      const attachment=event.target.closest('[data-my-support-attachment]');
      if(attachment){
        try{
          const session=(await supabase.auth.getSession()).data.session;
          const response=await fetch(SUPABASE_URL+'/functions/v1/flamexbot-support',{
            method:'POST',headers:{Authorization:'Bearer '+session.access_token,apikey:SUPABASE_KEY,'Content-Type':'application/json'},
            body:JSON.stringify({action:'my_download_attachment',ticket_id:selectedId,message_id:attachment.dataset.mySupportAttachment,index:Number(attachment.dataset.attachmentIndex||0)})
          });
          if(!response.ok)throw new Error('Не удалось открыть вложение.');
          const blob=await response.blob(),url=URL.createObjectURL(blob);
          const preview=document.createElement('div');preview.className='support-attachment-modal';
          preview.innerHTML=blob.type.startsWith('image/')?'<div class="support-attachment-dialog"><button type="button" class="support-attachment-close" aria-label="Закрыть">×</button><img alt="Вложение обращения"></div>':'<div class="support-attachment-dialog"><button type="button" class="support-attachment-close" aria-label="Закрыть">×</button><p>Файл из обращения</p><a class="primary" download="support-attachment" href="'+url+'">Скачать вложение</a></div>';
          if(blob.type.startsWith('image/'))preview.querySelector('img').src=url;
          host.append(preview);
          const close=()=>{preview.remove();URL.revokeObjectURL(url);};
          preview.addEventListener('click',event=>{if(event.target===preview||event.target.closest('.support-attachment-close'))close();});
        }catch(error){toast(error.message||'Не удалось открыть вложение.');}
        return;
      }
      if(event.target.closest('#my-support-new')){
        const url='https://t.me/Flamexgame';
        const webApp=window.Telegram?.WebApp;
        if(typeof webApp?.openTelegramLink==='function')webApp.openTelegramLink(url);
        else toast('Открой Telegram-бота FLAMEXBOT и выбери «Техническая поддержка».');
        return;
      }
      const reopen=event.target.closest('#my-support-reopen');
      if(reopen){reopen.disabled=true;try{await call({action:'my_reopen',ticket_id:reopen.dataset.ticketId});toast('Обращение снова открыто.');await loadList();}catch(error){toast(error.message||'Не удалось открыть обращение.');reopen.disabled=false;}return;}
    });
    host.addEventListener('submit',async event=>{
      const ratingForm=event.target.closest('#my-support-rating');
      if(ratingForm){
        event.preventDefault();const button=ratingForm.querySelector('button[type="submit"]');button.disabled=true;
        try{await call({action:'my_rate',ticket_id:ratingForm.dataset.ticketId,rating:Number(ratingForm.elements.rating.value),comment:String(ratingForm.elements.comment.value||'')});toast('Оценка отправлена.');await loadList();}
        catch(error){toast(error.message||'Не удалось отправить оценку.');button.disabled=false;}
        return;
      }
      const form=event.target.closest('#my-support-reply');if(!form)return;
      event.preventDefault();
      const button=form.querySelector('button[type="submit"]');button.disabled=true;
      try{await call({action:'my_reply',ticket_id:form.dataset.ticketId,content:form.elements.content.value});toast('Сообщение отправлено поддержке.');await loadList();}
      catch(error){toast(error.message||'Не удалось отправить сообщение.');button.disabled=false;}
    });
    const refresh=()=>loadList().catch(error=>{listRoot.innerHTML='<div class="empty-state">Не удалось загрузить обращения. Попробуй ещё раз.</div>';console.warn('My support list:',error?.message||error);});
    host.querySelector('#my-support-search').addEventListener('keydown',event=>{if(event.key==='Enter')refresh();});
    host.querySelector('#my-support-filter').addEventListener('change',refresh);
  }
  await loadList();
}

async function renderSupportCenter(host) {
  host.innerHTML = '<section class="page-heading"><div class="eyebrow">FLAMEXBOT · SUPPORT DESK</div><h1>Техническая поддержка</h1><p class="muted">Обращения пользователей и история ответов.</p></section><section class="support-template-panel"><div class="section-heading"><h3>Шаблоны ответов</h3></div><div id="support-template-list"><p class="muted">Загружаем шаблоны…</p></div><form id="support-template-form" hidden><input type="hidden" name="id"><input name="title" maxlength="80" placeholder="Название шаблона" required><textarea name="content" rows="3" maxlength="10000" placeholder="Текст ответа. Переменные: {name}, {ticket_number}" required></textarea><button class="outline small" type="submit">Сохранить шаблон</button><button class="outline small" type="button" id="support-template-cancel">Отмена</button></form></section><section class="support-template-panel"><div class="section-heading"><h3>Категории обращений</h3></div><div id="support-category-list"><p class="muted">Загружаем категории…</p></div><form id="support-category-form" hidden><input type="hidden" name="slug"><input name="title" maxlength="60" placeholder="Название категории" required><input name="description" maxlength="160" placeholder="Краткое описание (необязательно)"><input name="sort_order" type="number" min="0" max="10000" value="100" placeholder="Порядок"><button class="outline small" type="submit">Сохранить категорию</button><button class="outline small" type="button" id="support-category-cancel">Отмена</button></form></section><div class="support-ticket-toolbar"><input id="support-ticket-search" type="search" placeholder="Номер обращения или тема…"><select id="support-ticket-filter"><option value="">Все статусы</option><option value="open">Открытые</option><option value="in_progress">В работе</option><option value="waiting_user">Ожидают пользователя</option><option value="resolved">Решённые</option><option value="closed">Закрытые</option></select><button class="outline small" id="support-ticket-refresh" type="button">↻</button></div><div class="support-ticket-workspace"><aside class="support-ticket-list-panel"><div class="section-heading"><h3>Обращения</h3></div><div id="support-ticket-list"></div></aside><section id="support-ticket-detail" class="support-ticket-detail-panel"><div class="empty-state">Выбери обращение.</div></section></div><section class="support-staff-panel" id="support-staff-panel" hidden><div class="section-heading"><h3>Сотрудники поддержки</h3></div><form id="support-staff-add"><input name="profile_id" placeholder="UUID профиля сотрудника" required><select name="role"><option value="agent">Сотрудник</option><option value="support_admin">Администратор поддержки</option></select><button class="outline small" type="submit">Добавить</button></form><div id="support-staff-list"></div></section>';
  const call = async body => {
    const result = await supabase.functions.invoke('flamexbot-support', { body });
    if (result.error || result.data?.error) throw new Error(result.data?.message || result.data?.error || result.error?.message || 'Ошибка поддержки');
    return result.data;
  };
  const labels = { open: 'Открыт', in_progress: 'В работе', waiting_user: 'Ожидает пользователя', resolved: 'Решён', closed: 'Закрыт' };
  let templates = [];
  const templateRoot = host.querySelector('#support-template-list');
  const templateForm = host.querySelector('#support-template-form');
  if(state.isSupportAdmin&&templateForm)templateForm.hidden=false;
  const categoryRoot=host.querySelector('#support-category-list');
  const categoryForm=host.querySelector('#support-category-form');
  if(state.isSupportAdmin&&categoryForm)categoryForm.hidden=false;
  const loadSupportCategories=async()=>{
    const data=await call({action:'category_list'});
    const categories=data.categories||[];
    host.__supportCategories=categories;
    const root=host.querySelector('#support-category-list');
    if(root)root.innerHTML=categories.map(item=>'<article class="support-template-row"><div><b>'+esc(item.title)+(item.is_active?'':' · выключена')+'</b><small>'+esc(item.slug)+(item.description?' · '+esc(item.description):'')+' · порядок '+Number(item.sort_order||0)+'</small></div>'+(state.isSupportAdmin?'<div class="support-template-actions"><button type="button" class="outline small" data-support-category-edit="'+esc(item.slug)+'">Изменить</button>'+(item.is_active?'<button type="button" class="outline small" data-support-category-disable="'+esc(item.slug)+'">Отключить</button>':'')+'</div>':'')+'</article>').join('')||'<p class="muted">Категорий пока нет.</p>';
  };
  const loadTemplates = async () => {
    const data = await call({ action: 'template_list' });
    templates = data.templates || [];
    host.__supportTemplates=templates;
    const currentTemplateRoot=host.querySelector('#support-template-list');
    if(currentTemplateRoot)currentTemplateRoot.innerHTML=templates.map(item=>'<article class="support-template-row"><div><b>'+esc(item.title)+'</b><small>'+esc(item.content.slice(0,180))+'</small></div><div class="support-template-actions"><button type="button" class="outline small" data-support-template-use="'+esc(item.id)+'">Вставить</button>'+(state.isSupportAdmin?'<button type="button" class="outline small" data-support-template-edit="'+esc(item.id)+'">Изменить</button><button type="button" class="outline small" data-support-template-delete="'+esc(item.id)+'">Удалить</button>':'')+'</div></article>').join('')||'<p class="muted">Шаблонов пока нет.</p>';
  };

  let tickets = [];
  let selectedId = null;
  let staffRows = [];
  const listRoot = host.querySelector('#support-ticket-list');
  const detailRoot = host.querySelector('#support-ticket-detail');
  const renderList = () => {
    listRoot.innerHTML = tickets.map(ticket =>
      '<button type="button" class="support-ticket-choice ' + (ticket.id === selectedId ? 'selected' : '') + '" data-support-ticket="' + esc(ticket.id) + '">' +
      '<span><b>#' + Number(ticket.ticket_number) + ' · ' + esc(ticket.subject) + '</b><small>' + esc(ticket.display_name || ticket.telegram_username || ticket.telegram_user_id) + ' · ' + esc((host.__supportCategories||[]).find(item=>item.slug===ticket.category)?.title||ticket.category) + '</small></span>' +
      '<i class="support-status-pill">' + esc(labels[ticket.status] || ticket.status) + '</i><small class="support-priority-label">'+esc(({normal:'Обычный',high:'Повышенный',critical:'Критический'}[ticket.priority]||'Обычный'))+'</small></button>'
    ).join('') || '<p class="muted">Обращений пока нет.</p>';
  };
  const loadDetail = async id => {
    selectedId = id;
    const data = await call({ action: 'detail', ticket_id: id });
    const ticket = data.ticket;
    const messages = data.messages || [];
    const audit = data.audit || [];
    detailRoot.innerHTML = '<div class="support-ticket-detail-head"><div><div class="eyebrow">ОБРАЩЕНИЕ #' + Number(ticket.ticket_number) + '</div><h2>' + esc(ticket.subject) + '</h2><p>' + esc(ticket.display_name) + ' · ' + esc((host.__supportCategories||[]).find(item=>item.slug===ticket.category)?.title||ticket.category) + '</p></div><span class="support-status-pill">' + esc(labels[ticket.status] || ticket.status) + '</span></div>' +
      '<div class="support-ticket-thread">' + messages.map(message => {
        const role = message.author_role === 'internal' ? 'internal' : (['owner', 'agent'].includes(message.author_role) ? 'staff' : 'user');
        const attachments = (message.attachments || []).map((file, index) =>
          '<button type="button" class="support-attachment-open" data-support-attachment="' + esc(message.id) + '" data-attachment-index="' + index + '">📎 ' + esc(file.file_name || (file.type === 'photo' ? 'Скриншот' : 'Вложение')) + '</button>'
        ).join('');
        return '<article class="support-ticket-message ' + role + '"><small>' + esc(labels[message.author_role] || ({ user: 'Пользователь', agent: 'Поддержка', owner: 'Владелец', internal: 'Внутренняя заметка' }[message.author_role] || message.author_role)) + ' · ' + esc(formatMskDateTime(message.created_at)) + '</small><p>' + esc(message.message_text || '') + '</p>' + attachments + '</article>';
      }).join('') + '</div>' +
      (audit.length ? '<div class="support-ticket-audit"><b>История действий</b>' + audit.map(item => '<small>' + esc(({ticket_created:'Обращение создано',reply_sent:'Ответ отправлен',internal_note:'Добавлена заметка',status_changed:'Изменён статус',assigned:'Назначен сотрудник'}[item.action] || item.action)) + ' · ' + esc(formatMskDateTime(item.created_at)) + '</small>').join('') + '</div>' : '') +
      '<form id="support-ticket-status-form" data-ticket-id="' + esc(ticket.id) + '"><label>Статус<select name="status">' + Object.entries(labels).map(([key, value]) => '<option value="' + key + '" ' + (ticket.status === key ? 'selected' : '') + '>' + value + '</option>').join('') + '</select></label>' + (state.isSupportAdmin ? '<label>Приоритет<select name="priority"><option value="normal" '+(ticket.priority==='normal'?'selected':'')+'>Обычный</option><option value="high" '+(ticket.priority==='high'?'selected':'')+'>Повышенный</option><option value="critical" '+(ticket.priority==='critical'?'selected':'')+'>Критический</option></select></label>' : '') + (state.isSupportAdmin ? '<label>Ответственный<select name="assignee_profile_id"><option value="">Не назначен</option>' + staffRows.map(item => '<option value="' + esc(item.profile_id) + '" ' + (ticket.assigned_to === item.profile_id ? 'selected' : '') + '>' + esc(item.profiles?.display_name || item.profiles?.username || item.profiles?.telegram_id || item.profile_id) + '</option>').join('') + '</select></label>' : '') + '<button class="outline small" type="submit">Сохранить</button></form>' +
      '<form id="support-ticket-reply-form" data-ticket-id="' + esc(ticket.id) + '"><textarea name="content" rows="3" maxlength="10000" placeholder="Ответ пользователю или внутренняя заметка…" required></textarea><label class="support-internal-toggle"><input type="checkbox" name="internal"> Внутренняя заметка</label><button class="primary" type="submit">Отправить</button></form>';
    renderList();
  };
  const loadList = async () => {
    const search = host.querySelector('#support-ticket-search').value || '';
    const status = host.querySelector('#support-ticket-filter').value || '';
    const data = await call({ action: 'list', search, status });
    tickets = data.tickets || [];
    if (selectedId && tickets.some(ticket => ticket.id === selectedId)) await loadDetail(selectedId);
    else if (tickets.length) await loadDetail(tickets[0].id);
    else { selectedId = null; detailRoot.innerHTML = '<div class="empty-state">Нет обращений по выбранному фильтру.</div>'; }
    renderList();
  };
  if (host.dataset.supportHandlersBound !== 'true') {
    host.dataset.supportHandlersBound = 'true';
    host.addEventListener('click', async event => {
      const categoryEdit=event.target.closest('[data-support-category-edit]');
      if(categoryEdit){const formNow=host.querySelector('#support-category-form');const item=(host.__supportCategories||[]).find(row=>row.slug===categoryEdit.dataset.supportCategoryEdit);if(item&&formNow){formNow.elements.slug.value=item.slug;formNow.elements.title.value=item.title;formNow.elements.description.value=item.description||'';formNow.elements.sort_order.value=Number(item.sort_order||100);formNow.scrollIntoView({behavior:'smooth',block:'center'});}return;}
      const categoryDisable=event.target.closest('[data-support-category-disable]');
      if(categoryDisable){if(!confirm('Отключить категорию? Существующие обращения сохранят свою категорию.'))return;try{await call({action:'category_disable',slug:categoryDisable.dataset.supportCategoryDisable});await loadSupportCategories();toast('Категория отключена.');}catch(error){toast(error.message||'Не удалось отключить категорию.');}return;}
      if(event.target.closest('#support-category-cancel')){const formNow=host.querySelector('#support-category-form');formNow?.reset();if(formNow)formNow.elements.slug.value='';return;}
      const templateUse=event.target.closest('[data-support-template-use]');
      if(templateUse){
        const item=(host.__supportTemplates||[]).find(row=>row.id===templateUse.dataset.supportTemplateUse);
        const textarea=host.querySelector('#support-ticket-reply-form textarea[name="content"]');
        const ticket=tickets.find(row=>row.id===selectedId);
        if(item&&textarea){textarea.value=String(item.content||'').replace(/\{name\}/g,ticket?.display_name||'').replace(/\{ticket_number\}/g,String(ticket?.ticket_number||''));textarea.focus();}
        return;
      }
      const templateEdit=event.target.closest('[data-support-template-edit]');
      if(templateEdit){const formNow=host.querySelector('#support-template-form');const item=(host.__supportTemplates||[]).find(row=>row.id===templateEdit.dataset.supportTemplateEdit);if(item&&formNow){formNow.elements.id.value=item.id;formNow.elements.title.value=item.title;formNow.elements.content.value=item.content;formNow.scrollIntoView({behavior:'smooth',block:'center'});}return;}
      const templateDelete=event.target.closest('[data-support-template-delete]');
      if(templateDelete){if(!confirm('Удалить шаблон ответа?'))return;try{await call({action:'template_delete',id:templateDelete.dataset.supportTemplateDelete});await loadTemplates();toast('Шаблон удалён.');}catch(error){toast(error.message||'Не удалось удалить шаблон.');}return;}
      if(event.target.closest('#support-template-cancel')){const formNow=host.querySelector('#support-template-form');formNow?.reset();if(formNow)formNow.elements.id.value='';return;}

      const ticketButton = event.target.closest('[data-support-ticket]');
      if (ticketButton) { try { await loadDetail(ticketButton.dataset.supportTicket); } catch (error) { toast(error.message); } return; }
      const attachment = event.target.closest('[data-support-attachment]');
      if (attachment) {
        try {
          const session = (await supabase.auth.getSession()).data.session;
          const response = await fetch(SUPABASE_URL + '/functions/v1/flamexbot-support', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + session.access_token, apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'download_attachment', ticket_id: selectedId, message_id: attachment.dataset.supportAttachment, index: Number(attachment.dataset.attachmentIndex || 0) })
          });
          if (!response.ok) throw new Error('Не удалось открыть вложение.');
          const blob = await response.blob();
          const url = URL.createObjectURL(blob);
          const preview = document.createElement('div');
          preview.className = 'support-attachment-modal';
          preview.innerHTML = blob.type.startsWith('image/')
            ? '<div class="support-attachment-dialog"><button type="button" class="support-attachment-close" aria-label="Закрыть">×</button><img alt="Вложение обращения"></div>'
            : '<div class="support-attachment-dialog"><button type="button" class="support-attachment-close" aria-label="Закрыть">×</button><p>Файл из обращения</p><a class="primary" download="support-attachment" href="'+url+'">Скачать вложение</a></div>';
          if(blob.type.startsWith('image/'))preview.querySelector('img').src=url;
          host.append(preview);
          const closePreview=()=>{preview.remove();URL.revokeObjectURL(url);};
          preview.addEventListener('click',event=>{if(event.target===preview||event.target.closest('.support-attachment-close'))closePreview();});
        } catch (error) { toast(error.message || 'Не удалось открыть вложение.'); }
        return;
      }
      const removeStaff = event.target.closest('[data-support-staff-remove]');
      if (removeStaff) { try { await call({ action: 'staff_remove', profile_id: removeStaff.dataset.supportStaffRemove }); toast('Сотрудник удалён.'); await loadStaff(); } catch (error) { toast(error.message || 'Не удалось удалить сотрудника.'); } return; }
      if (event.target.closest('#support-ticket-refresh')) loadList().catch(error => toast(error.message));
    });
    host.addEventListener('submit', async event => {

      const form = event.target;
      if(form.id==='support-category-form'){
        event.preventDefault();const fd=new FormData(form);
        try{await call({action:'category_save',slug:String(fd.get('slug')||''),title:String(fd.get('title')||''),description:String(fd.get('description')||''),sort_order:Number(fd.get('sort_order')||100)});form.reset();form.elements.slug.value='';await loadSupportCategories();toast('Категория сохранена.');}
        catch(error){toast(error.message||'Не удалось сохранить категорию.');}
        return;
      }
      if(form.id==='support-template-form'){
        event.preventDefault();const fd=new FormData(form);
        try{await call({action:'template_save',id:String(fd.get('id')||''),title:String(fd.get('title')||''),content:String(fd.get('content')||'')});form.reset();form.elements.id.value='';await loadTemplates();toast('Шаблон сохранён.');}
        catch(error){toast(error.message||'Не удалось сохранить шаблон.');}
        return;
      }

      if (form.id === 'support-ticket-reply-form') {
        event.preventDefault();
        const button = form.querySelector('button[type="submit"]');
        button.disabled = true;
        const fd = new FormData(form);
        try {
          await call({ action: fd.has('internal') ? 'internal_note' : 'reply', ticket_id: form.dataset.ticketId, content: String(fd.get('content') || '') });
          toast(fd.has('internal') ? 'Заметка сохранена.' : 'Ответ отправлен пользователю.');
          await loadList();
        } catch (error) { toast(error.message || 'Не удалось отправить ответ.'); button.disabled = false; }
      } else if (form.id === 'support-ticket-status-form') {
        event.preventDefault();
        const fd = new FormData(form);
        try {
          await call({ action: 'status', ticket_id: form.dataset.ticketId, status: String(fd.get('status') || 'open') });
          if (state.isSupportAdmin) {
            await call({ action: 'set_priority', ticket_id: form.dataset.ticketId, priority: String(fd.get('priority') || 'normal') });
            await call({ action: 'assign', ticket_id: form.dataset.ticketId, assignee_profile_id: String(fd.get('assignee_profile_id') || '') || null });
          }
          toast('Обращение обновлено.'); await loadList();
        } catch (error) { toast(error.message || 'Не удалось обновить обращение.'); }
      } else if (form.id === 'support-staff-add') {
        event.preventDefault();
        const fd = new FormData(form);
        try { await call({ action: 'staff_add', profile_id: String(fd.get('profile_id') || ''), role: String(fd.get('role') || 'agent') }); toast('Сотрудник добавлен.'); form.reset(); await loadStaff(); }
        catch (error) { toast(error.message || 'Не удалось добавить сотрудника.'); }
      }
    });
    host.addEventListener('change', event => { if (event.target.id === 'support-ticket-filter') loadList().catch(error => toast(error.message)); });
    host.addEventListener('keydown', event => { if (event.target.id === 'support-ticket-search' && event.key === 'Enter') { event.preventDefault(); loadList().catch(error => toast(error.message)); } });
  }
  if (state.isSupportAdmin) host.querySelector('#support-staff-panel').hidden = false;
  if (!state.isAdmin) host.querySelector('#support-staff-add').hidden = true;
  async function loadStaff() {
    if (!state.isSupportAdmin) return;
    const data = await call({ action: 'staff_list' });
    staffRows = data.staff || [];
    const root = host.querySelector('#support-staff-list');
    if (root) root.innerHTML = staffRows.map(item => '<div class="support-staff-row"><span><b>' + esc(item.profiles?.display_name || item.profiles?.username || item.profiles?.telegram_id || item.profile_id) + '</b><small>' + esc(item.role==='support_admin'?'Администратор поддержки':'Сотрудник') + '</small></span>'+(state.isAdmin?'<button type="button" class="outline small" data-support-staff-remove="' + esc(item.profile_id) + '">Убрать</button>':'')+'</div>').join('') || '<p class="muted">Дополнительных сотрудников нет.</p>';
  }
  try { await loadStaff(); await loadTemplates(); await loadSupportCategories(); await loadList(); } catch (error) { toast(error.message || 'Не удалось загрузить обращения.'); }
}

async function renderPersonalAssistant(host) {
  host.innerHTML='<div class="empty-state">Загружаем личного помощника…</div>';
  const call=async body=>{
    const {data,error}=await supabase.functions.invoke('flamexbot-personal-assistant',{body});
    if(error||data?.error)throw new Error(data?.message||data?.error||error?.message||'Ошибка личного помощника');
    return data;
  };
  let rules=[],availableGifts=[],userGifts=[],history=[],quickReplies=[],editingRule=null,businessStatus=null,editingQuickReply=null;
  const giftCard=(gift,owned=false)=>{
    const details=gift.gift||gift;
    const sticker=details.sticker||gift.sticker||{};
    const title=details.title||details.name||details.emoji||sticker.emoji||'Подарок Telegram';
    const emoji=details.emoji||sticker.emoji||'🎁';
    const price=details.star_count??details.price??null;
    const quantity=details.total_count??null;
    const remaining=details.remaining_count??null;
    const unique=gift.unique_gift||details.unique_gift||null;
    const traits=unique?[unique.name,unique.model?.name,unique.symbol?.name,unique.backdrop?.name,unique.rarity_per_mille!=null?'Редкость '+Number(unique.rarity_per_mille)+'/1000':null].filter(Boolean):[];
    const fileId=String(sticker.file_id||'');
    const art=fileId?'<span class="assistant-gift-art"><img data-gift-file-id="'+esc(fileId)+'" alt="" loading="lazy"><span>'+esc(emoji)+'</span></span>':'<span class="assistant-gift-emoji">'+esc(emoji)+'</span>';
    return '<article class="assistant-gift-card">'+art+'<div><b>'+esc(title)+'</b><small>'+(price==null?'Стоимость не указана':Number(price).toLocaleString('ru-RU')+' ⭐')+(quantity==null?'':' · Тираж '+Number(quantity))+(remaining==null?'':' · Осталось '+Number(remaining))+'</small>'+(traits.length?'<small>'+esc(traits.join(' · '))+'</small>':'')+'</div></article>';
  };
  const renderRules=()=>{
    const root=host.querySelector('#assistant-rules');if(!root)return;
    root.innerHTML=rules.map(rule=>'<article class="assistant-rule-card"><div><b>'+esc(rule.name)+'</b><small>'+(rule.trigger_type==='any'?'Любое входящее сообщение':rule.trigger_type==='phrase'?'Точная фраза: '+esc((rule.keywords||[]).join(', ')):rule.trigger_type==='user'?'Выбранные пользователи: '+(rule.target_telegram_ids||[]).length:rule.trigger_type==='absence'?'Режим отсутствия':'Ключевые слова: '+esc((rule.keywords||[]).join(', ')))+' · '+(rule.schedule_enabled?'По расписанию':'Всегда')+'</small><p>'+esc(rule.reply_text)+'</p></div><div class="assistant-rule-actions"><label><input type="checkbox" data-assistant-toggle="'+esc(rule.id)+'" '+(rule.enabled?'checked':'')+'> Вкл.</label><button type="button" class="outline small" data-assistant-edit="'+esc(rule.id)+'">Изменить</button><button type="button" class="outline small" data-assistant-delete="'+esc(rule.id)+'">Удалить</button></div></article>').join('')||'<p class="muted">Правил пока нет. Создай первое правило автоответа.</p>';
  };
  const renderQuickReplies=()=>{
    const root=host.querySelector('#assistant-quick-replies-list');if(!root)return;
    root.innerHTML=quickReplies.map(item=>'<article class="assistant-quick-reply"><div><b>'+esc(item.name)+'</b><small>'+esc(item.category)+'</small><p>'+esc(item.content)+'</p></div><div class="assistant-rule-actions"><button type="button" class="outline small" data-quick-reply-copy="'+esc(item.id)+'">Копировать</button><button type="button" class="outline small" data-quick-reply-edit="'+esc(item.id)+'">Изменить</button><button type="button" class="outline small" data-quick-reply-delete="'+esc(item.id)+'">Удалить</button></div></article>').join('')||'<p class="muted">Шаблонов пока нет. Создай первый быстрый ответ.</p>';
  };
  const renderGifts=()=>{
    const available=host.querySelector('#assistant-available-gifts'),owned=host.querySelector('#assistant-user-gifts');
    if(available)available.innerHTML=availableGifts.map(gift=>giftCard(gift)).join('')||'<p class="muted">Telegram не вернул доступные подарки.</p>';
    if(owned)owned.innerHTML=userGifts.map(gift=>giftCard(gift,true)).join('')||'<p class="muted">Полученные подарки не найдены или Telegram не предоставил данные.</p>';
    host.querySelectorAll('img[data-gift-file-id]').forEach(async img=>{
      try{
        const session=(await supabase.auth.getSession()).data.session;
        const response=await fetch(SUPABASE_URL+'/functions/v1/flamexbot-personal-assistant',{method:'POST',headers:{Authorization:'Bearer '+session.access_token,apikey:SUPABASE_KEY,'Content-Type':'application/json'},body:JSON.stringify({action:'gift_image',file_id:img.dataset.giftFileId})});
        if(!response.ok)throw new Error('image unavailable');
        const url=URL.createObjectURL(await response.blob());
        img.onload=()=>{img.closest('.assistant-gift-art')?.classList.add('has-image');URL.revokeObjectURL(url);};
        img.onerror=()=>{img.hidden=true;URL.revokeObjectURL(url);};
        img.src=url;
      }catch{img.hidden=true;}
    });
  };
  const load=async()=>{
    const [rulesData,statusData,historyData,quickReplyData]=await Promise.all([call({action:'list_rules'}),call({action:'business_status'}),call({action:'history'}),call({action:'quick_replies_list'})]);
    rules=rulesData.rules||[];businessStatus=statusData;history=historyData.events||[];quickReplies=quickReplyData.quick_replies||[];
    const status=host.querySelector('#assistant-business-status');
    if(status)status.innerHTML=statusData.connected
      ? '<span class="assistant-status-ok">Telegram Business подключён</span><div class="right-chips">'+rightsChips(statusData.rights||{})+'</div><small class="muted">Доступные инструменты зависят от разрешений выше. Чтобы изменить права или отключить FLAMEXBOT: Telegram → Настройки → Telegram Business → Чат-боты.</small>'
      : '<span class="assistant-status-warning">Telegram Business не подключён. Автоответы недоступны.</span><p class="muted">Открой Telegram → Настройки → Telegram Business → Чат-боты, выбери FLAMEXBOT и выдай необходимые разрешения. После подключения обнови этот экран.</p><div class="right-chips">'+rightsChips(statusData.rights||{})+'</div>';
    const form=host.querySelector('#assistant-rule-form');
    if(form)form.querySelectorAll('input,select,textarea,button').forEach(el=>{if(el.name!=='cancel')el.disabled=!(statusData.connected&&statusData.can_reply);});
    renderRules();
    renderQuickReplies();
    await loadBusinessChats();
    const historyRoot=host.querySelector('#assistant-history');
    if(historyRoot)historyRoot.innerHTML=history.slice(0,20).map(item=>'<div class="assistant-history-row"><b>'+esc(item.status==='sent'?'Ответ отправлен':item.status==='failed'?'Ошибка отправки':'Пропущено')+'</b><small>'+esc(item.reason||item.trigger_type)+' · '+esc(formatMskDateTime(item.created_at))+'</small></div>').join('')||'<p class="muted">История автоматизаций пока пуста.</p>';
  };
  const loadBusinessChats=async()=>{
    const root=host.querySelector('#assistant-business-chats');if(!root)return;
    root.innerHTML='<p class="muted">Загружаем доступные чаты…</p>';
    const {data,error}=await supabase.functions.invoke('business-chat-send',{body:{action:'list_chats'}});
    if(error||data?.error){root.innerHTML='<p class="muted">Не удалось загрузить список чатов. Проверь подключение Telegram Business.</p>';return;}
    const chats=data?.chats||[];
    root.innerHTML=chats.map(chat=>{
      const id=String(chat.telegram_user_id||chat.telegram_chat_id||'');
      const name=[chat.first_name,chat.last_name].filter(Boolean).join(' ')||(chat.username?'@'+chat.username:'Telegram-чат');
      return '<div class="assistant-business-chat"><span><b>'+esc(name)+'</b><small>'+(chat.username?'@'+esc(chat.username)+' · ':'')+'ID '+esc(id)+'</small></span><button type="button" class="outline small" data-assistant-exclude-user="'+esc(id)+'" '+(!/^\d{5,20}$/.test(id)?'disabled':'')+'>В исключения</button></div>';
    }).join('')||'<p class="muted">Подключённых чатов пока нет.</p>';
  };
  const resetForm=()=>{editingRule=null;host.querySelector('#assistant-rule-form')?.reset();host.querySelector('#assistant-rule-id').value='';host.querySelector('#assistant-rule-submit').textContent='Создать правило';};
  const resetQuickReply=()=>{editingQuickReply=null;host.querySelector('#assistant-quick-reply-form')?.reset();host.querySelector('#assistant-quick-reply-id').value='';host.querySelector('#assistant-quick-reply-submit').textContent='Добавить быстрый ответ';};
  host.innerHTML='<section class="page-heading"><div class="eyebrow">FLAMEXBOT · PERSONAL TOOLS</div><h1>Личный помощник</h1><p class="muted">Автоматизация личных Telegram Business-чатов и просмотр доступных подарков.</p></section>'+
    '<section class="assistant-connection-panel" id="assistant-business-status">Проверяем Telegram Business…</section>'+
    '<section class="assistant-panel assistant-business-chats-panel"><div class="section-heading"><h3>Подключённые чаты</h3><button class="outline small" type="button" id="assistant-refresh-chats">Обновить</button></div><p class="muted">Добавляй отдельные чаты в исключения конкретного правила автоответа.</p><div id="assistant-business-chats"><p class="muted">Загружаем чаты…</p></div></section>'+
    '<div class="assistant-layout"><section class="assistant-panel"><div class="section-heading"><h3>Автоответы</h3><span>Персональные правила</span></div><form id="assistant-rule-form"><input type="hidden" name="id" id="assistant-rule-id"><label>Название правила<input name="name" maxlength="80" placeholder="Например, Ночной режим" required></label><label>Условие<select name="trigger_type"><option value="keyword">По ключевым словам</option><option value="phrase">Точное совпадение фразы</option><option value="user">От выбранных пользователей</option><option value="absence">Режим отсутствия (по расписанию)</option><option value="any">Любое входящее сообщение</option></select></label><label>Ключевые слова или фразы<input name="keywords" maxlength="500" placeholder="привет, здравствуйте, помощь"></label><label>Telegram ID выбранных пользователей<input name="target_telegram_ids" maxlength="2000" placeholder="Только для условия «От выбранных пользователей»"></label><label>Текст ответа<textarea name="reply_text" rows="3" maxlength="2000" placeholder="Текст автоматического ответа" required></textarea></label><label class="assistant-schedule-toggle"><input type="checkbox" name="schedule_enabled"> Ограничить время работы</label><div class="assistant-time-row"><label>С<input type="time" name="active_start" value="22:00"></label><label>До<input type="time" name="active_end" value="08:00"></label></div><div class="assistant-time-row"><label>Задержка, сек.<input type="number" name="delay_seconds" min="0" max="30" value="0"></label><label>Пауза, сек.<input type="number" name="cooldown_seconds" min="0" max="86400" value="3600"></label><label>Ответов на чат<input type="number" name="max_replies_per_chat" min="1" max="20" value="1"></label></div><label>Исключения Telegram ID<input name="excluded_telegram_ids" maxlength="2000" placeholder="ID через запятую"></label><div class="assistant-form-actions"><button class="primary" id="assistant-rule-submit" type="submit">Создать правило</button><button class="outline small" type="button" name="cancel" id="assistant-rule-cancel">Сбросить</button></div></form><div id="assistant-rules"></div></section>'+
    '<section class="assistant-panel assistant-gifts-panel"><div class="section-heading"><h3>Подарки Telegram</h3><span>Данные из Bot API</span></div><div class="assistant-gift-actions"><button class="outline small" id="assistant-load-available" type="button">Доступные подарки</button><button class="outline small" id="assistant-load-owned" type="button">Мои подарки</button></div><div class="assistant-gift-section"><h4>Доступные для отправки ботом</h4><div id="assistant-available-gifts"><p class="muted">Нажми «Доступные подарки», чтобы загрузить список.</p></div></div><div class="assistant-gift-section"><h4>Подарки твоего Telegram-аккаунта</h4><div id="assistant-user-gifts"><p class="muted">Нажми «Мои подарки», чтобы проверить доступность данных.</p></div></div></section></div>'+
    '<section class="assistant-panel assistant-quick-replies-panel"><div class="section-heading"><h3>Быстрые ответы</h3><span>Личные шаблоны</span></div><form id="assistant-quick-reply-form"><input type="hidden" name="id" id="assistant-quick-reply-id"><div class="assistant-quick-reply-fields"><label>Название<input name="name" maxlength="80" placeholder="Например, График работы" required></label><label>Категория<input name="category" maxlength="40" value="Общее" required></label></div><textarea name="content" rows="3" maxlength="2000" placeholder="Текст быстрого ответа" required></textarea><div class="assistant-form-actions"><button class="primary" type="submit" id="assistant-quick-reply-submit">Добавить быстрый ответ</button><button class="outline small" type="button" id="assistant-quick-reply-reset">Сбросить</button></div></form><div id="assistant-quick-replies-list"></div></section>'+
    '<section class="assistant-panel assistant-history-panel"><div class="section-heading"><h3>История автоответов</h3></div><div id="assistant-history"></div></section>';
  enhanceCollapsibleSections(host, [
    {selector:'.assistant-business-chats-panel',key:'assistant-chats',title:'Подключённые чаты'},
    {selector:'.assistant-gifts-panel',key:'assistant-gifts',title:'Подарки Telegram'},
    {selector:'.assistant-history-panel',key:'assistant-history',title:'История автоответов'}
  ]);
  if(host.dataset.assistantHandlersBound!=='true'){
    host.dataset.assistantHandlersBound='true';
    host.addEventListener('submit',async event=>{
      if(event.target.id==='assistant-quick-reply-form'){
        event.preventDefault();const form=event.target,fd=new FormData(form),button=host.querySelector('#assistant-quick-reply-submit');button.disabled=true;
        try{
          await call({action:'quick_reply_save',quick_reply:{id:String(fd.get('id')||'')||null,name:String(fd.get('name')||''),category:String(fd.get('category')||'Общее'),content:String(fd.get('content')||'')}});
          toast('Быстрый ответ сохранён.');resetQuickReply();await load();
        }catch(error){toast(error.message||'Не удалось сохранить быстрый ответ.');}
        finally{button.disabled=false;}
        return;
      }
      if(event.target.id!=='assistant-rule-form')return;
      event.preventDefault();const form=event.target,fd=new FormData(form),button=host.querySelector('#assistant-rule-submit');
      button.disabled=true;button.textContent='Сохраняем…';
      try{
        const data=await call({action:'save_rule',rule:{id:String(fd.get('id')||'')||null,name:String(fd.get('name')||''),trigger_type:String(fd.get('trigger_type')||'keyword'),keywords:String(fd.get('keywords')||'').split(',').map(x=>x.trim()).filter(Boolean),reply_text:String(fd.get('reply_text')||''),schedule_enabled:fd.has('schedule_enabled'),active_start:String(fd.get('active_start')||''),active_end:String(fd.get('active_end')||''),delay_seconds:Number(fd.get('delay_seconds')||0),cooldown_seconds:Number(fd.get('cooldown_seconds')||3600),max_replies_per_chat:Number(fd.get('max_replies_per_chat')||1),excluded_telegram_ids:String(fd.get('excluded_telegram_ids')||'').split(',').map(x=>x.trim()).filter(Boolean)}});
        toast('Правило сохранено.');resetForm();await load();
      }catch(error){toast(error.message||'Не удалось сохранить правило.');}
      finally{button.disabled=false;button.textContent=editingRule?'Сохранить правило':'Создать правило';}
    });
    host.addEventListener('click',async event=>{
      if(event.target.closest('#assistant-quick-reply-reset')){resetQuickReply();return;}
      const copyQuick=event.target.closest('[data-quick-reply-copy]');
      if(copyQuick){const item=quickReplies.find(row=>row.id===copyQuick.dataset.quickReplyCopy);if(item){try{await navigator.clipboard.writeText(item.content);toast('Текст скопирован.');}catch{toast('Не удалось скопировать текст.');}}return;}
      const editQuick=event.target.closest('[data-quick-reply-edit]');
      if(editQuick){const item=quickReplies.find(row=>row.id===editQuick.dataset.quickReplyEdit);if(!item)return;editingQuickReply=item;const form=host.querySelector('#assistant-quick-reply-form');for(const [key,value] of Object.entries({id:item.id,name:item.name,category:item.category,content:item.content})){const field=form.elements.namedItem(key);if(field)field.value=value??'';}host.querySelector('#assistant-quick-reply-submit').textContent='Сохранить ответ';form.scrollIntoView({behavior:'smooth',block:'center'});return;}
      const deleteQuick=event.target.closest('[data-quick-reply-delete]');
      if(deleteQuick){if(!confirm('Удалить быстрый ответ?'))return;try{await call({action:'quick_reply_delete',id:deleteQuick.dataset.quickReplyDelete});toast('Быстрый ответ удалён.');await load();}catch(error){toast(error.message||'Не удалось удалить быстрый ответ.');}return;}
      if(event.target.closest('#assistant-refresh-chats')){await loadBusinessChats();return;}
      const excludeUser=event.target.closest('[data-assistant-exclude-user]');
      if(excludeUser){
        const field=host.querySelector('#assistant-rule-form [name="excluded_telegram_ids"]');
        const ids=String(field?.value||'').split(',').map(value=>value.trim()).filter(Boolean);
        if(excludeUser.dataset.assistantExcludeUser&&!ids.includes(excludeUser.dataset.assistantExcludeUser))ids.push(excludeUser.dataset.assistantExcludeUser);
        if(field)field.value=ids.join(', ');
        toast('Telegram ID добавлен в исключения формы правила.');
        return;
      }
      const edit=event.target.closest('[data-assistant-edit]');
      if(edit){const rule=rules.find(item=>item.id===edit.dataset.assistantEdit);if(!rule)return;editingRule=rule;const form=host.querySelector('#assistant-rule-form');for(const [key,value] of Object.entries({id:rule.id,name:rule.name,trigger_type:rule.trigger_type,keywords:(rule.keywords||[]).join(', '),target_telegram_ids:(rule.target_telegram_ids||[]).join(', '),reply_text:rule.reply_text,schedule_enabled:rule.schedule_enabled,active_start:String(rule.active_start||'').slice(0,5),active_end:String(rule.active_end||'').slice(0,5),delay_seconds:rule.delay_seconds,cooldown_seconds:rule.cooldown_seconds,max_replies_per_chat:rule.max_replies_per_chat,excluded_telegram_ids:(rule.excluded_telegram_ids||[]).join(', ')})){const field=form.elements.namedItem(key);if(field){if(field.type==='checkbox')field.checked=Boolean(value);else field.value=value??'';}}host.querySelector('#assistant-rule-submit').textContent='Сохранить правило';return;}
      const remove=event.target.closest('[data-assistant-delete]');
      if(remove){if(!confirm('Удалить это правило автоответа?'))return;try{await call({action:'delete_rule',id:remove.dataset.assistantDelete});toast('Правило удалено.');await load();}catch(error){toast(error.message||'Не удалось удалить правило.');}return;}
      const toggle=event.target.closest('[data-assistant-toggle]');
      if(toggle){try{await call({action:'toggle_rule',id:toggle.dataset.assistantToggle,enabled:toggle.checked});await load();}catch(error){toggle.checked=!toggle.checked;toast(error.message||'Не удалось изменить правило.');}return;}
      if(event.target.closest('#assistant-rule-cancel'))resetForm();
      if(event.target.closest('#assistant-load-available')){const root=host.querySelector('#assistant-available-gifts');root.innerHTML='<p class="muted">Загружаем список…</p>';try{const data=await call({action:'gifts_available'});availableGifts=data.gifts||[];renderGifts();}catch(error){root.textContent=error.message||'Telegram не предоставил список подарков.';}}
      if(event.target.closest('#assistant-load-owned')){const root=host.querySelector('#assistant-user-gifts');root.innerHTML='<p class="muted">Проверяем данные Telegram…</p>';try{const data=await call({action:'gifts_user'});userGifts=data.gifts||[];renderGifts();if(!data.available)root.innerHTML='<p class="muted">'+esc(data.message||'Telegram не предоставил данные о подарках этого аккаунта.')+'</p>';}catch(error){root.textContent=error.message||'Не удалось получить подарки.';}}
    });
  }
  try{await load();}catch(error){toast(error.message||'Не удалось загрузить личного помощника.');}
}

async function renderDailyMissions(host) {
  const uid=state.session.user.id;
  const today=moscowDateKey();
  const [catalog,progress,claims]=await Promise.all([
    supabase.rpc('get_flamexbot_daily_tasks'),
    supabase.rpc('get_flamexbot_daily_task_progress'),
    supabase.from('flamexbot_daily_task_claims').select('task_code,xp_reward').eq('user_id',uid).eq('task_date',today)
  ]);
  const progressByCode=new Map((progress.data||[]).map(item=>[item.task_code,item]));
  const completed=new Set((claims.data||[]).map(item=>item.task_code));
  const tasks=catalog.data||[];
  const totalXp=(claims.data||[]).reduce((sum,item)=>sum+(item.xp_reward||0),0);
  const claimedCount=completed.size;
  const doneCount=tasks.filter(t=>progressByCode.get(t.task_code)?.completed===true).length;
  const maxXp=tasks.reduce((sum,t)=>sum+(Number(t.xp_reward)||0),0);
  host.innerHTML=`<div class="page-heading"><div class="eyebrow">НОВЫЙ ЦИКЛ КАЖДЫЙ ДЕНЬ</div><h1>Ежедневные задания <span>⚡</span></h1><p class="muted">Каждый день система выбирает три новых испытания. Выполняй их, забирай XP и прокачивай свой уровень.</p></div>
    <section class="daily-mission-hero"><div><span class="mission-live-dot"></span><b>Сегодняшний набор</b><small>Обновление ежедневно в 00:00 МСК · ${formatMskDate(today,{day:'numeric',month:'long'})}</small></div><strong>+ ${totalXp} / ${maxXp} XP <small>забрано ${claimedCount} из ${tasks.length} · готово ${doneCount} из ${tasks.length}</small></strong></section>
    <div class="daily-task-list">${tasks.map(t=>{
      const stat=progressByCode.get(t.task_code)||{current_progress:0,target_progress:1,completed:false};
      const current=Number(stat.current_progress)||0,target=Math.max(1,Number(stat.target_progress)||1);
      const claimed=completed.has(t.task_code),done=stat.completed===true||current>=target;
      const percent=Math.min(100,Math.round(current/target*100));
      return `<article class="daily-task task-v2 ${claimed?'claimed':done?'ready':''}">
        <div class="daily-task-icon">${featureIllustration(dailyTaskIllustration(t),t.title,'daily-task-art')}</div>
        <div class="daily-task-copy"><div class="task-title-line"><b>${esc(t.title)}</b><span class="task-reward">+${t.xp_reward} XP</span></div><p>${esc(t.description||'')}</p>
          <div class="task-progress-track"><span style="width:${percent}%"></span></div>
          <small>${claimed?'Награда уже у тебя':done?'Выполнено — забери награду':`Прогресс: ${Math.min(current,target)}/${target}`}</small>
        </div>
        <button class="${done&&!claimed?'primary':'outline'} small" data-claim-task="${esc(t.task_code)}" ${!done||claimed?'disabled':''}>${claimed?'Получено':done?'Забрать XP':'В процессе'}</button>
      </article>`;
    }).join('')||'<div class="empty-state">Новый набор заданий скоро появится.</div>'}</div>
    <div class="daily-task-footer"><span>🎯</span><div><b>Задания меняются автоматически</b><small>Прогресс рассчитывается на сервере только по твоим чатам. Награду за одно задание можно забрать один раз в день.</small></div></div>
    ${catalog.error||progress.error||claims.error?'<p class="business-warning">Не удалось загрузить прогресс заданий: '+esc(catalog.error?.message||progress.error?.message||claims.error?.message||'попробуй ещё раз')+'</p>':''}`;
  host.querySelectorAll('[data-claim-task]').forEach(btn=>btn.addEventListener('click',async()=>{
    const taskCode=btn.dataset.claimTask;
    btn.disabled=true;btn.classList.add('is-loading');
    const {data,error}=await supabase.rpc('claim_flamexbot_daily_task',{p_task_code:taskCode});
    if(error){const raw=error.message||'';toast(raw.includes('already claimed')?'Награда уже получена сегодня':raw.includes('not active today')?'Набор заданий обновился. Открой страницу ещё раз.':raw.includes('task_code_check')?'Награда временно недоступна. Обнови страницу и попробуй ещё раз.':'Не удалось забрать награду: '+raw);btn.disabled=false;btn.classList.remove('is-loading');return;}
    await supabase.rpc('sync_flamexbot_achievements');
    toast('Получено +'+(data?.xp_reward||0)+' XP');
    await renderDailyMissions(host);
  }));
}

async function renderAchievements(host) {
  const uid=state.session.user.id;
  await supabase.rpc('sync_flamexbot_achievements');
  const [all,earned,taskClaims,leaderboard]=await Promise.all([
    supabase.from('achievements').select('id,code,title,description,icon,points').order('points'),
    supabase.from('user_achievements').select('achievement_id,earned_at').eq('user_id',uid),
    supabase.from('flamexbot_daily_task_claims').select('xp_reward').eq('user_id',uid),
    supabase.rpc('get_flamexbot_leaderboard')
  ]);
  const got=new Map((earned.data||[]).map(x=>[x.achievement_id,x]));
  const achievementXp=(all.data||[]).filter(a=>got.has(a.id)).reduce((sum,a)=>sum+(a.points||0),0);
  const totalXp=achievementXp+(taskClaims.data||[]).reduce((sum,x)=>sum+(x.xp_reward||0),0);
  const level=Math.floor(totalXp/100)+1,progress=totalXp%100;
  const items=all.data||[];
  const rarity=points=>points>=200?['Легендарное','legendary']:points>=100?['Эпическое','epic']:points>=50?['Редкое','rare']:['Обычное','common'];
  host.innerHTML=`<div class="page-heading"><div class="eyebrow">ТВОЯ КОЛЛЕКЦИЯ</div><h1>Достижения <span>🏆</span></h1><p class="muted">Не ежедневные поручения, а настоящие вехи твоего пути в FLAMEXBOT. Каждая награда открывается за конкретное достижение.</p></div>
    <section class="business-card level-card level-card-v2"><div class="level-line"><div><small>ТВОЙ УРОВЕНЬ</small><h2>Уровень ${level}</h2><div class="level-badges">${badgeMarkup(state.profileBadges)}</div></div><strong>${totalXp} XP</strong></div><div class="xp-track"><span style="width:${progress}%"></span></div><div class="level-foot"><small>${progress}/100 XP до следующего уровня</small><b>${got.size} / ${items.length} открыто</b></div></section>
    <div class="achievement-filter-row"><button class="achievement-filter active" data-achievement-filter="all">Все <span>${items.length}</span></button><button class="achievement-filter" data-achievement-filter="earned">Полученные <span>${got.size}</span></button><button class="achievement-filter" data-achievement-filter="locked">Закрытые <span>${items.length-got.size}</span></button></div>
    <div class="achievement-grid achievement-grid-v2">${items.map(a=>{
      const e=got.get(a.id),r=rarity(a.points||0);
      return `<article class="achievement-card achievement-v2 ${e?'earned':'locked'} rarity-${r[1]}" data-achievement-state="${e?'earned':'locked'}">
        <div class="achievement-icon-wrap"><div class="achievement-icon">${esc(a.icon||'✦')}</div><span class="achievement-glint"></span></div>
        <div class="achievement-copy"><div class="achievement-card-top"><b>${esc(a.title)}</b><span class="achievement-rarity">${r[0]}</span></div><p>${esc(a.description||'')}</p><small>${e?'Открыто '+formatMskDate(e.earned_at):'Ещё впереди'} · +${a.points} XP</small></div>
        <span class="achievement-state-mark">${e?'✓':'🔒'}</span>
      </article>`;
    }).join('')||'<div class="empty-state">Каталог достижений пока пуст.</div>'}</div>
    <section class="leaderboard-panel leaderboard-v2"><div class="section-heading"><div><div class="eyebrow">РЕЙТИНГ СООБЩЕСТВА</div><h3>Таблица лидеров</h3></div><span class="leaderboard-live">● LIVE</span></div><div class="leaderboard-list">${(leaderboard.data||[]).map((u,i)=>`<div class="leaderboard-row community-leaderboard-row"><strong class="leaderboard-rank-value">#${i+1}</strong><span class="leaderboard-avatar">${avatar(u.avatar_url||u.telegram_photo_url,u.display_name||u.username||'Участник')}</span><span class="leaderboard-person"><b title="${esc(u.display_name||u.username||'Участник')}">${esc(u.display_name||u.username||'Участник')}</b><small>Уровень ${Number(u.level)||1}</small></span><em class="leaderboard-xp">${Number(u.xp||0).toLocaleString('ru-RU')} XP</em></div>`).join('')||'<div class="empty-state">Рейтинг появится, когда участники начнут получать XP.</div>'}</div></section>
    ${all.error||earned.error||taskClaims.error||leaderboard.error?'<p class="business-warning">Не удалось полностью загрузить коллекцию или рейтинг.</p>':''}`;
  host.querySelectorAll('[data-achievement-filter]').forEach(btn=>btn.addEventListener('click',()=>{
    host.querySelectorAll('[data-achievement-filter]').forEach(x=>x.classList.toggle('active',x===btn));
    const filter=btn.dataset.achievementFilter;
    host.querySelectorAll('[data-achievement-state]').forEach(card=>card.hidden=filter!=='all'&&card.dataset.achievementState!==filter);
  }));
}


async function renderCommands(host) {
  const entries=[
    {syntax:'.ping',title:'Проверка связи',description:'Проверяет, что FLAMEXBOT отвечает в текущем Business-диалоге.',access:'free',group:'Основные'},
    {syntax:'.help',title:'Справка',description:'Показывает список команд прямо в переписке.',access:'free',group:'Основные'},
    {syntax:'.inf',title:'Справка (короткий алиас)',description:'То же самое, что .help.',access:'free',group:'Основные'},
    {syntax:'/start',title:'Запустить бота',description:'Показывает приветствие и кнопку открытия FLAMEXBOT.',access:'free',group:'Личный чат с ботом'},
    {syntax:'/app',title:'Открыть Mini App',description:'Показывает кнопку запуска приложения и включает кнопку меню Telegram.',access:'free',group:'Личный чат с ботом'},
    {syntax:'/ping',title:'Проверка бота',description:'Проверяет, что бот отвечает в личном чате.',access:'free',group:'Личный чат с ботом'},
    {syntax:'/status',title:'Статус Telegram Business',description:'Показывает, подключён ли Business и какие права выданы.',access:'free',group:'Личный чат с ботом'},
    {syntax:'/help',title:'Помощь в личном чате',description:'Объясняет, что команды управления нужно отправлять в переписке с человеком.',access:'free',group:'Личный чат с ботом'},
    {syntax:'/commands',title:'Справка по командам',description:'Открывает ту же справку, что и /help.',access:'free',group:'Личный чат с ботом'},
    {syntax:'/premium',title:'Купить или продлить Premium',description:'Создаёт счёт Telegram Stars на 30 дней. Оплата разовая, автоматического продления нет.',access:'free',group:'Подписка · личный чат'},
    {syntax:'.commands',title:'Полный справочник',description:'Открывает список всех доступных команд в переписке.',access:'free',group:'Основные'},
    {syntax:'.mute',title:'Переключить мут',description:'Бесплатная команда: удаляет новые входящие сообщения в текущем Business-диалоге. Требуется право Telegram Business «Удалять все сообщения».',access:'free',group:'Управление чатом'},
    {syntax:'.sticker',title:'Создать стикер',description:'Ответь на фотографию: создаёт PNG-стикер 512×512 и добавляет его в твой набор FLAMEXBOT.',access:'free',group:'Медиа'},
    {syntax:'.round',title:'Круглое фото',description:'Ответь на фото: создаёт PNG с круглой обрезкой и прозрачным фоном.',access:'free',group:'Медиа'},
    {syntax:'.wanted',title:'Розыск',description:'Ответь на фото: создаёт шуточный постер «РОЗЫСК» с именем или username отправителя фото.',access:'free',group:'Медиа'},
    {syntax:'.stories',title:'История 3×3',description:'Ответь на фото: нарезает его на 9 частей и публикует 9 историй от Business-аккаунта. Нужны права управления историями.',access:'free',group:'Медиа'},
    {syntax:'.audio',title:'Отправить как аудио',description:'Ответь на MP3 или M4A: отправляет файл как музыкальный трек, а не голосовое.',access:'free',group:'Аудио'},
    {syntax:'.voice',title:'Отправить как голосовое',description:'Ответь на OGG/Opus, MP3 или M4A: отправляет файл как голосовое сообщение.',access:'free',group:'Аудио'},
    {syntax:'.font текст',title:'Красивый шрифт',description:'Преобразует латиницу в Unicode-стиль, а кириллицу выделяет жирным.',access:'free',group:'Оформление'},
    {syntax:'.crop',title:'Обрезать фото',description:'Ответь на фотографию: обрежет её по центру в квадрат.',access:'free',group:'Медиа'},
    {syntax:'.resize ШИРИНА ВЫСОТА',title:'Изменить размер фото',description:'Ответь на фотографию и укажи стороны от 64 до 2048 px, например .resize 1080 1080.',access:'free',group:'Медиа'},
    {syntax:'.rotate 90',title:'Повернуть фото',description:'Ответь на фотографию: поворачивает на 90, 180 или 270 градусов.',access:'free',group:'Медиа'},
    {syntax:'.compress',title:'Сжать фото',description:'Ответь на фотографию: уменьшает размер JPEG-файла.',access:'free',group:'Медиа'},
    {syntax:'.monitor',title:'Включить журнал активности',description:'Включает журнал сообщений только в текущем подключённом Business-диалоге.',access:'free',group:'Мониторинг'},
    {syntax:'.stopmonitor',title:'Остановить мониторинг',description:'Останавливает журнал активности текущего Business-диалога.',access:'free',group:'Мониторинг'},
    {syntax:'.monitorlog',title:'История активности',description:'Показывает до 15 последних сообщений после включения мониторинга.',access:'free',group:'Мониторинг'},
    {syntax:'.antimute',title:'Переключить антимут',description:'Повторно отправляет ваше сообщение от имени Business-аккаунта и удаляет оригинал. Для включения нужны Premium и право «Удалять все сообщения»; выключение бесплатно.',access:'premium',group:'Управление чатом'},
    
    {syntax:'.afk причина',title:'Переключить автоответ',description:'Повторный запуск .afk выключает автоответ. При включении можно указать текст ответа.',access:'premium',group:'Автоматизация'},
    {syntax:'.autoread',title:'Автопрочтение',description:'Автоматически отмечает входящие сообщения прочитанными только в этом диалоге.',access:'premium',group:'Автоматизация'},
    {syntax:'.autotyping',title:'Статус набора',description:'Включает статус «печатает…» только в этом диалоге.',access:'premium',group:'Автоматизация'},
    {syntax:'.autovoice',title:'Статус записи голосового',description:'Включает статус записи голосового только в этом диалоге.',access:'premium',group:'Автоматизация'},
    {syntax:'.mutestick',title:'Фильтр стикеров',description:'Автоматически удаляет входящие стикеры только в этом диалоге.',access:'premium',group:'Фильтры'},
    {syntax:'.antimat',title:'Антимат',description:'Фильтрует часть ненормативной лексики только в этом диалоге.',access:'premium',group:'Фильтры'},
    {syntax:'.timeprofile',title:'Московское время',description:'Устанавливает часовой пояс FLAMEXBOT, например .timeprofile +3 или .timeprofile -5.',access:'premium',group:'Профиль'},
    {syntax:'.time',title:'Время в имени Telegram',description:'Переключает отображение текущего времени в имени подключённого Telegram Business-аккаунта. Требуется право изменения имени.',access:'premium',group:'Профиль'},
    {syntax:'.bold текст',title:'Жирный текст',description:'Отправляет указанный текст жирным начертанием.',access:'premium',group:'Оформление'},
    {syntax:'.dumb текст',title:'Игровое оформление',description:'Преобразует текст в шуточный стиль.',access:'premium',group:'Оформление'},
    {syntax:'.link текст',title:'Ссылка на диалог',description:'Создаёт ссылку на текущий Telegram-диалог.',access:'premium',group:'Оформление'},
    {syntax:'.copyp',title:'Копировать профиль',description:'Копирует в подключённый Business-профиль имя, аватарку и описание собеседника.',access:'premium',group:'Профиль'},
    {syntax:'.qr текст',title:'QR-код',description:'Создаёт изображение QR-кода для ссылки или текста до 512 символов.',access:'free',group:'Утилиты'},
    {syntax:'.id',title:'ID собеседника',description:'Показывает Telegram ID, ID чата и username собеседника.',access:'free',group:'Утилиты'},
    {syntax:'.chatid',title:'ID диалога',description:'Показывает идентификатор текущего Business-чата.',access:'free',group:'Утилиты'},
    {syntax:'.date',title:'Дата и время',description:'Показывает текущую дату и время по Москве.',access:'free',group:'Утилиты'},
    {syntax:'.poll вопрос | вариант 1 | вариант 2',title:'Опрос Telegram',description:'Создаёт нативный опрос в текущем чате. От 2 до 12 вариантов.',access:'free',group:'Telegram'},
    {syntax:'.checklist название | задача 1 | задача 2',title:'Список дел Telegram',description:'Отправляет интерактивный список дел, который участники могут отмечать выполненным.',access:'free',group:'Telegram'},
    {syntax:'.location широта долгота',title:'Отправить геопозицию',description:'Отправляет точку на карте по указанным координатам.',access:'free',group:'Telegram'},
    {syntax:'.venue широта долгота | место | адрес',title:'Карточка места',description:'Отправляет место с названием, адресом и точкой на карте.',access:'free',group:'Telegram'},
    {syntax:'.contact телефон | имя | фамилия',title:'Отправить контакт',description:'Формирует и отправляет контакт по указанным данным.',access:'free',group:'Telegram'},
    {syntax:'.pin',title:'Закрепить сообщение',description:'Ответь командой на сообщение, чтобы закрепить его в подключённом Business-чате.',access:'free',group:'Telegram'},
    {syntax:'.unpin',title:'Открепить сообщение',description:'Ответь командой на закреплённое сообщение, чтобы убрать закрепление.',access:'free',group:'Telegram'},
    {syntax:'.calc выражение',title:'Калькулятор',description:'Считает выражения со скобками и операциями +, −, ×, ÷, %.',access:'free',group:'Утилиты'},
    {syntax:'.upper текст',title:'В верхний регистр',description:'Преобразует текст в заглавные буквы.',access:'free',group:'Работа с текстом'},
    {syntax:'.lower текст',title:'В нижний регистр',description:'Преобразует текст в строчные буквы.',access:'free',group:'Работа с текстом'},
    {syntax:'.reverse текст',title:'Перевернуть текст',description:'Меняет порядок символов в тексте.',access:'free',group:'Работа с текстом'},
    {syntax:'.count текст',title:'Подсчёт символов',description:'Считает количество символов в тексте.',access:'free',group:'Работа с текстом'},
    {syntax:'.wordcount текст',title:'Подсчёт слов',description:'Считает количество слов в тексте.',access:'free',group:'Работа с текстом'},
    {syntax:'.choose A | B',title:'Случайный выбор',description:'Выбирает один из вариантов, разделённых символом |.',access:'free',group:'Утилиты'},
    {syntax:'.roll 100',title:'Случайное число',description:'Выдаёт случайное число от 1 до заданного максимума.',access:'free',group:'Утилиты'},
    {syntax:'.advertising',title:'Реферальная ссылка',description:'Создаёт персональную ссылку FLAMEXBOT. Приглашённый пользователь получает бонус Premium на 3 дня по условиям программы.',access:'free',group:'Приглашения'},
    {syntax:'.profile',title:'Публичная карточка',description:'Показывает имя, username, Telegram ID, доступное описание профиля и дату рождения, если Telegram её раскрывает. Если телефон недоступен, отображается «Нету доступа».',access:'free',group:'Профиль'},
    {syntax:'.streak 7',title:'Установить огонёк',description:'Мгновенно создаёт или устанавливает серию на указанное число дней (1–3650). Только владелец и администраторы.',access:'admin',group:'Администрация'},
    {syntax:".uncopyp",title:"Восстановить профиль",description:"Восстанавливает исходные имя, описание и аватарку после .copyp. Требуется Premium.",access:"premium",group:"Профиль"},
    {syntax:".history",title:"Опубликовать историю",description:"Ответь командой на фото или видео: фото автоматически кадрируется под вертикальный формат 1080×1920. Для видео пока нужен вертикальный формат 720×1280 до 60 секунд. Нужны права управления историями.",access:"free",group:"Медиа и переписки"},
    {syntax:".clone",title:"Копия сообщения",description:"Ответь командой на сообщение собеседника: бот скопирует поддерживаемый текст или медиа с пометкой.",access:"free",group:"Медиа и переписки"},
    {syntax:".panic",title:"Очистить Business-переписку",description:"Использует Telegram Business deleteBusinessMessages для удаления доступных сообщений у обоих. Telegram сохраняет ограничение по времени удаления — до 48 часов.",access:"free",group:"Медиа и переписки"},
    {syntax:".warn N",title:"Автомут",description:"Включает автоматический мут после 2–100 сообщений подряд; повтори .warn с тем же числом или без числа, чтобы выключить.",access:"free",group:"Управление чатом"},
    {syntax:".antimut",title:"Антимут (алиас)",description:"Альтернативное имя команды .antimute.",access:"premium",group:"Управление чатом"},
    {syntax:".dice",title:"Бросить кубик",description:"Анимированный бросок кубика с результатом.",access:"free",group:"Развлечения"},
    {syntax:".кубик",title:"Бросить кубик (русский алиас)",description:"То же самое, что .dice.",access:"free",group:"Развлечения"},
    {syntax:".rps камень",title:"Камень, ножницы, бумага",description:"Сыграть с FLAMEXBOT. Допустимые варианты: камень, ножницы, бумага.",access:"free",group:"Развлечения"},
    {syntax:".кнб камень",title:"КНБ (русский алиас)",description:"То же самое, что .rps. Укажи камень, ножницы или бумага.",access:"free",group:"Развлечения"},
    {syntax:".rate",title:"Оценка собеседника",description:"Случайная оценка от 0 до 100.",access:"free",group:"Развлечения"},
    {syntax:".оценить",title:"Оценка (русский алиас)",description:"То же самое, что .rate.",access:"free",group:"Развлечения"},
    {syntax:".coin",title:"Монетка",description:"Случайно выбирает орёл или решку.",access:"free",group:"Развлечения"},
    {syntax:".монетка",title:"Монетка (русский алиас)",description:"То же самое, что .coin.",access:"free",group:"Развлечения"},
    {syntax:".8ball вопрос",title:"Магический шар",description:"Отвечает на заданный вопрос случайным предсказанием.",access:"free",group:"Развлечения"},
    {syntax:".шар вопрос",title:"Магический шар (русский алиас)",description:"То же самое, что .8ball.",access:"free",group:"Развлечения"},
    {syntax:".ship",title:"Совместимость",description:"Шуточная случайная оценка совместимости.",access:"free",group:"Развлечения"},
    {syntax:".совместимость",title:"Совместимость (русский алиас)",description:"То же самое, что .ship.",access:"free",group:"Развлечения"},
    {syntax:".aura",title:"Аура",description:"Случайное шуточное описание ауры.",access:"premium",group:"Premium-развлечения"},
    {syntax:".fortune",title:"Предсказание",description:"Случайное шуточное предсказание.",access:"premium",group:"Premium-развлечения"},
    {syntax:".mood",title:"Настроение",description:"Случайное шуточное описание настроения.",access:"premium",group:"Premium-развлечения"},
    {syntax:".adminhelp",title:"Справка администрации",description:"Полный список административных команд.",access:"admin",group:"Администрация"},
    {syntax:".admhelp",title:"Справка администрации (алиас)",description:"То же самое, что .adminhelp.",access:"admin",group:"Администрация"},
    {syntax:".stats",title:"Статистика",description:"Сводная статистика FLAMEXBOT. Нужны права просмотра статистики.",access:"admin",group:"Администрация"},
    {syntax:".botstats",title:"Статистика (алиас)",description:"То же самое, что .stats.",access:"admin",group:"Администрация"},
    {syntax:".user ID",title:"Карточка пользователя",description:"Показывает данные аккаунта по Telegram ID. Нужны права поиска пользователей.",access:"admin",group:"Администрация"},
    {syntax:".userinfo ID",title:"Карточка пользователя (алиас)",description:"То же самое, что .user.",access:"admin",group:"Администрация"},
    {syntax:".grantpremium ID ДНИ",title:"Выдать Premium",description:"Выдаёт Premium на срок в днях. Только Основатель.",access:"admin",group:"Администрация"},
    {syntax:".givepremium ID ДНИ",title:"Выдать Premium (алиас)",description:"То же самое, что .grantpremium. Только Основатель.",access:"admin",group:"Администрация"},
    {syntax:".revokepremium ID",title:"Снять Premium",description:"Снимает подписку пользователя. Только Основатель.",access:"admin",group:"Администрация"},
    {syntax:".delpremium ID",title:"Снять Premium (алиас)",description:"То же самое, что .revokepremium. Только Основатель.",access:"admin",group:"Администрация"},
    {syntax:".banuser ID причина",title:"Заблокировать пользователя",description:"Блокирует аккаунт FLAMEXBOT. Нужны права управления блокировками.",access:"admin",group:"Администрация"},
    {syntax:".unbanuser ID",title:"Разблокировать пользователя",description:"Снимает блокировку аккаунта. Нужны права управления блокировками.",access:"admin",group:"Администрация"},
    {syntax:".addadmin ID роль",title:"Назначить сотрудника",description:"Добавляет администратора или модератора. Только Основатель.",access:"admin",group:"Администрация"},
    {syntax:".deladmin ID",title:"Снять роль сотрудника",description:"Удаляет роль сотрудника. Только Основатель.",access:"admin",group:"Администрация"},
    {syntax:".admins",title:"Список персонала",description:"Показывает сотрудников проекта. Нужны права управления персоналом.",access:"admin",group:"Администрация"},
    {syntax:".audit",title:"Журнал администрации",description:"Последние административные действия. Нужны права просмотра журнала.",access:"admin",group:"Администрация"},
    {syntax:".broadcast текст",title:"Рассылка",description:"Отправляет объявление пользователям. Только Основатель.",access:"admin",group:"Администрация"},
    {syntax:".setperm ID право on|off",title:"Настроить права",description:"Меняет отдельное разрешение сотрудника. Только Основатель.",access:"admin",group:"Администрация"},
    {syntax:".myrights",title:"Мои права",description:"Показывает роль и разрешения текущего сотрудника.",access:"admin",group:"Администрация"}
  ];
  const filters=[['all','Все'],['free','Бесплатные'],['premium','Premium'],['admin','Администрация']];
  host.innerHTML='<div class="page-heading"><div class="eyebrow">FLAMEXBOT COMMAND CENTER</div><h1>Все команды <span>⌘</span></h1><p class="muted">Полный справочник команд. Отправляй их прямо в нужной Telegram Business-переписке — без @username и ID. Команды управления не применяются к диалогам владельца FLAMEXBOT.</p></div>'+
    '<section class="commands-toolbar"><label class="commands-search"><span>⌕</span><input id="commands-search" type="search" placeholder="Найти команду или функцию…"/></label><div class="commands-filters">'+filters.map(([key,label])=>'<button type="button" class="command-filter '+key+'" data-command-filter="'+key+'">'+label+'</button>').join('')+'</div></section>'+
    '<div class="commands-result-meta"><span id="commands-count">'+entries.length+' команд и вариантов</span><span>Префикс: <code>.</code> или <code>/</code></span></div>'+
    '<div id="commands-list" class="commands-list"></div>'+
    '<div class="business-note">Уровень доступа проверяется сервером. Отключение функций доступно бесплатно там, где это указано. Команды работают в личной переписке Telegram Business с конкретным собеседником.</div>';
  let activeFilter='all';
  const list=host.querySelector('#commands-list');
  const search=host.querySelector('#commands-search');
  const draw=()=>{
    const query=(search.value||'').trim().toLowerCase();
    const visible=entries.filter(item=>(activeFilter==='all'||item.access===activeFilter)&&(!query||[item.syntax,item.title,item.description,item.group].join(' ').toLowerCase().includes(query)));
    host.querySelector('#commands-count').textContent='Показано '+visible.length+' из '+entries.length;
    const groups=[...new Set(visible.map(item=>item.group))];
    list.innerHTML=groups.map(group=>'<section class="commands-group"><div class="commands-group-title">'+esc(group)+'<span>'+visible.filter(item=>item.group===group).length+'</span></div><div class="commands-group-grid">'+visible.filter(item=>item.group===group).map(item=>'<article class="command-card command-'+item.access+'"><div class="command-card-top"><code>'+esc(item.syntax)+'</code><span class="command-access '+item.access+'">'+(item.access==='premium'?'✦ PREMIUM':item.access==='admin'?'♛ АДМИН':'FREE')+'</span></div><b>'+esc(item.title)+'</b><p>'+esc(item.description)+'</p><button type="button" class="command-copy" data-copy-command="'+esc(item.syntax)+'">Скопировать команду</button></article>').join('')+'</div></section>').join('')||'<div class="empty-state">По запросу ничего не найдено. Попробуй другое название.</div>';
    list.querySelectorAll('[data-copy-command]').forEach(button=>button.addEventListener('click',async()=>{
      const value=button.dataset.copyCommand;
      try{await navigator.clipboard.writeText(value);toast('Команда скопирована: '+value);}
      catch{const input=document.createElement('textarea');input.value=value;input.style.position='fixed';input.style.opacity='0';document.body.append(input);input.select();try{document.execCommand('copy');toast('Команда скопирована: '+value);}catch{toast('Не удалось скопировать команду');}input.remove();}
    }));
  };
  host.querySelectorAll('[data-command-filter]').forEach(button=>button.addEventListener('click',()=>{
    activeFilter=button.dataset.commandFilter;
    host.querySelectorAll('[data-command-filter]').forEach(item=>item.classList.toggle('active',item===button));
    draw();
  }));
  search.addEventListener('input',draw);
  draw();
}



async function requestStickerPack(action, body = {}) {
  const { data, error } = await supabase.functions.invoke('flamexbot-sticker-packs', { body: { action, ...body } });
  if (error || data?.error) throw new Error(data?.error || error?.message || 'Не удалось выполнить действие со стикер-паком.');
  return data;
}
let flamexLottiePromise = null;
async function getFlamexLottie() {
  if (!flamexLottiePromise) {
    flamexLottiePromise = import('https://esm.sh/lottie-web@5.13.0')
      .then(module => module.default || module)
      .catch(error => { flamexLottiePromise = null; throw error; });
  }
  return flamexLottiePromise;
}
async function fetchStickerPreview(fileId, fileUniqueId, packId, accessToken, cache = state.stickerPreviewUrls) {
  const cacheKey = String(packId || '') + ':' + String(fileUniqueId || fileId);
  const cached = cache.get(cacheKey);
  if (cached?.url && cached?.blob) return cached;
  const response = await fetch(SUPABASE_URL + '/functions/v1/flamexbot-sticker-packs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + accessToken },
    body: JSON.stringify({ action: 'preview', pack_id: packId, file_id: fileId, file_unique_id: fileUniqueId })
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || 'Не удалось загрузить стикер (' + response.status + ').');
  }
  const blob = await response.blob();
  const contentType = String(response.headers.get('content-type') || blob.type || '').split(';')[0].trim().toLowerCase();
  if (!blob.size || (!contentType.startsWith('image/') && contentType !== 'video/webm' && contentType !== 'application/x-tgsticker' && contentType !== 'application/gzip')) {
    throw new Error('Telegram вернул пустой файл или неподдерживаемый MIME-тип.');
  }
  const media = { url: URL.createObjectURL(blob), blob, contentType, format: contentType === 'video/webm' ? 'video' : contentType.includes('tgsticker') || contentType === 'application/gzip' ? 'animated' : 'static' };
  cache.set(cacheKey, media);
  return media;
}
async function decodeTgs(blob) {
  const bytes = await blob.arrayBuffer();
  const view = new Uint8Array(bytes);
  if (view.length > 1 && view[0] === 0x1f && view[1] === 0x8b) {
    if (typeof DecompressionStream !== 'function') throw new Error('Этот браузер не умеет воспроизводить TGS.');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stream).json();
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
async function mountStickerMedia(target, media, format) {
  let stage = target.querySelector('.sticker-preview-stage');
  if (!stage) {
    stage = document.createElement('div');
    stage.className = 'sticker-preview-stage';
    target.prepend(stage);
  }
  if (stage.__flamexLottie?.destroy) stage.__flamexLottie.destroy();
  delete stage.__flamexLottie;
  stage.replaceChildren();
  target.querySelector('.sticker-preview-error')?.remove();

  if (format === 'video' || media.contentType === 'video/webm') {
    const video = document.createElement('video');
    video.className = 'sticker-media-video';
    video.src = media.url; video.autoplay = true; video.loop = true; video.muted = true; video.playsInline = true; video.preload = 'metadata';
    video.setAttribute('aria-label', 'Анимированный Telegram стикер');
    video.addEventListener('loadeddata', () => target.classList.add('has-preview'), { once: true });
    video.addEventListener('error', () => showStickerPreviewError(target, 'Видео не поддерживается этим браузером.'), { once: true });
    stage.append(video); video.play().catch(() => {}); return;
  }
  if (format === 'animated' || media.format === 'animated') {
    const host = document.createElement('div'); host.className = 'sticker-media-lottie'; stage.append(host);
    try {
      const [lottie, animationData] = await Promise.all([getFlamexLottie(), decodeTgs(media.blob)]);
      if (!target.isConnected) return;
      stage.__flamexLottie = lottie.loadAnimation({ container: host, renderer: 'svg', loop: true, autoplay: true, animationData });
      stage.__flamexLottie.addEventListener('DOMLoaded', () => target.classList.add('has-preview'));
      stage.__flamexLottie.addEventListener('data_failed', () => showStickerPreviewError(target, 'Не удалось разобрать анимацию TGS.'));
    } catch (error) { showStickerPreviewError(target, error?.message || 'Не удалось открыть анимацию TGS.'); }
    return;
  }
  const image = document.createElement('img'); image.className = 'sticker-media-image'; image.alt = 'Предпросмотр стикера Telegram'; image.loading = 'lazy'; image.src = media.url;
  image.addEventListener('load', () => target.classList.add('has-preview'), { once: true });
  image.addEventListener('error', () => showStickerPreviewError(target, 'Изображение не удалось декодировать.'), { once: true });
  stage.append(image);
}
function showStickerPreviewError(target, message) {
  target.querySelector('.sticker-preview-error')?.remove();
  const error = document.createElement('div'); error.className = 'sticker-preview-error';
  const label = document.createElement('span'); label.textContent = message || 'Превью недоступно.';
  const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'outline small'; retry.textContent = 'Повторить';
  retry.addEventListener('click', () => target.dispatchEvent(new CustomEvent('flamex-preview-retry', { bubbles: true })));
  error.append(label, retry); target.append(error); target.classList.add('preview-failed');
}
async function prepareStickerUpload(file) {
  if (!file || !/^image\/(png|webp|jpeg)$/.test(file.type)) throw new Error('Выбери PNG, WEBP или JPG.');
  if (file.size > 20 * 1024 * 1024) throw new Error('Исходное изображение не должно превышать 20 МБ.');
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const context = canvas.getContext('2d', { alpha: true });
  if (!context) { bitmap.close?.(); throw new Error('Браузер не смог подготовить изображение.'); }
  context.clearRect(0, 0, 512, 512);
  const scale = Math.min(512 / bitmap.width, 512 / bitmap.height);
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  context.drawImage(bitmap, Math.round((512 - width) / 2), Math.round((512 - height) / 2), width, height);
  bitmap.close?.();
  let blob = null;
  for (const quality of [0.9, 0.82, 0.74, 0.66, 0.58, 0.5, 0.42]) {
    blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
    if (blob && blob.size <= 512 * 1024) break;
  }
  if (!blob || blob.size > 512 * 1024) {
    blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  }
  if (!blob || blob.size > 512 * 1024) throw new Error('Не удалось сжать изображение до 512 КБ. Выбери другое фото.');
  const mime = blob.type || 'image/webp';
  return new File([blob], mime === 'image/png' ? 'flamex-sticker.png' : 'flamex-sticker.webp', { type: mime });
}
async function uploadStickerPackFile(action, packId, title, sourceFile) {
  const file = await prepareStickerUpload(sourceFile);
  const sessionResult = await supabase.auth.getSession();
  const accessToken = sessionResult.data?.session?.access_token;
  if (!accessToken) throw new Error('Сессия истекла. Войди в FLAMEXBOT заново.');
  const form = new FormData();
  form.set('action', action);
  if (packId) form.set('pack_id', packId);
  if (title) form.set('title', title);
  form.set('sticker_file', file, file.name);
  const response = await fetch(SUPABASE_URL + '/functions/v1/flamexbot-sticker-packs', {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + accessToken },
    body: form,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result?.error) throw new Error(result?.error || 'Telegram не принял изображение.');
  return result;
}
async function renderStickerPack(host) {
  if (state.stickerPackRefreshTimer) clearInterval(state.stickerPackRefreshTimer);
  host.innerHTML = '<div class="sticker-studio-loading"><span class="loader-mark"><i></i><b></b></span><div><b>Открываем Sticker Studio</b><small>Синхронизируем наборы Telegram</small></div></div>';
  let loading = false;
  let refreshQueued = false;
  let stickerPreviewObserver = null;
  const upload = async (action, file, title = '') => {
    if (!file) return;
    const buttons = host.querySelectorAll('button');
    buttons.forEach(button => button.disabled = true);
    toast(action === 'create' ? 'Создаём стикер-пак…' : 'Добавляем стикер…');
    try {
      const result = await uploadStickerPackFile(action, state.selectedStickerPackId, title, file);
      if (result.pack?.id) state.selectedStickerPackId = result.pack.id;
      toast(action === 'create' ? 'Новый стикер-пак создан' : 'Стикер добавлен в Telegram');
      await load();
    } catch (error) {
      toast(error.message || 'Не удалось загрузить стикер');
    } finally {
      buttons.forEach(button => { if (button.isConnected) button.disabled = false; });
    }
  };
  const load = async () => {
    if (!host.isConnected || state.page !== 'sticker_pack') return;
    stickerPreviewObserver?.disconnect();
    stickerPreviewObserver = null;
    if (loading) { refreshQueued = true; return; }
    loading = true;
    try {
      const requestBody = state.selectedStickerPackId ? { pack_id: state.selectedStickerPackId } : {};
      const result = await requestStickerPack('get', requestBody);
      const pack = result.pack;
      const packs = result.packs || [];
      const stickers = result.stickers || [];
      if (pack?.id) state.selectedStickerPackId = pack.id;
      const options = packs.map(item => '<option value="' + esc(item.id) + '" ' + (item.id === pack?.id ? 'selected' : '') + '>' + esc(item.title) + '</option>').join('');
      const baseTitle = String(pack?.title || '').replace(/\s*\|\s*by\s+@flamexgame$/i, '').replace(/\s*Стикер пак$/i, '');
      const cards = stickers.map((sticker, index) => {
        const emoji = (sticker.emoji_list || [sticker.emoji || '✨']).join(' ');
        const keywords = (sticker.keywords || []).join(', ');
        const formatLabel = sticker.format === 'animated' ? 'АНИМАЦИЯ · TGS' : sticker.format === 'video' ? 'ВИДЕО · WEBM' : 'СТАТИЧНЫЙ · WEBP';
        return '<article class="sticker-studio-card" data-sticker-card="' + esc(sticker.file_id) + '" data-sticker-format="' + esc(sticker.format || 'static') + '">' +
          '<div class="sticker-studio-preview sticker-preview-media" data-sticker-preview="' + esc(sticker.file_id) + '" data-sticker-unique-id="' + esc(sticker.file_unique_id) + '" data-sticker-pack-id="' + esc(pack?.id || '') + '" data-sticker-format="' + esc(sticker.format || 'static') + '"><span class="sticker-preview-placeholder">✧</span><span class="sticker-format-tag">' + formatLabel + '</span><small>#' + (index + 1) + '</small></div>' +
          '<form class="sticker-studio-edit" data-sticker-edit="' + esc(sticker.file_id) + '">' +
          '<label>Эмодзи<input name="emoji_list" maxlength="160" value="' + esc(emoji) + '" placeholder="✨ 😎"></label>' +
          '<label>Ключевые слова<input name="keywords" maxlength="64" value="' + esc(keywords) + '" placeholder="огонь, flame"></label>' +
          '<button class="primary small" type="submit">Сохранить</button></form>' +
          '<div class="sticker-studio-card-actions">' +
          '<button class="outline small" type="button" data-sticker-move="-1" data-sticker-id="' + esc(sticker.file_id) + '" data-position="' + index + '" ' + (index === 0 ? 'disabled' : '') + ' aria-label="Переместить выше">↑</button>' +
          '<button class="outline small" type="button" data-sticker-move="1" data-sticker-id="' + esc(sticker.file_id) + '" data-position="' + index + '" ' + (index === stickers.length - 1 ? 'disabled' : '') + ' aria-label="Переместить ниже">↓</button>' +
          '<button class="danger small" type="button" data-sticker-delete="' + esc(sticker.file_id) + '">Удалить</button></div></article>';
      }).join('');
      const studioHead = '<div class="sticker-studio-head"><div><div class="eyebrow">FLAMEXBOT / STICKER STUDIO</div><h1>Стикер-паки</h1><p>Полное управление наборами Telegram в одном месте.</p></div><button class="outline small" id="sticker-pack-refresh" type="button">↻ Обновить</button></div>';
      const createPanel = '<section class="sticker-studio-create" id="sticker-create-panel" hidden><div class="sticker-studio-panel-head"><div><b>Новый набор</b><small>Название и первый стикер</small></div><button class="icon-button" id="sticker-create-close" type="button" aria-label="Закрыть">×</button></div><form id="sticker-create-form"><label>Название<input name="title" maxlength="48" placeholder="Например, Flamex Pack" required></label><label>Первый стикер<input name="sticker_file" type="file" accept="image/png,image/webp,image/jpeg" required></label><button class="primary" type="submit">Создать набор</button></form></section>';
      const selectedActions = pack ? '<section class="sticker-studio-toolbar">' +
        '<div class="sticker-studio-select-wrap"><label for="sticker-pack-select">Текущий набор</label><select id="sticker-pack-select">' + options + '</select></div>' +
        '<div class="sticker-studio-toolbar-actions"><button class="primary small" id="sticker-add-trigger" type="button">＋ Добавить</button><button class="outline small" id="sticker-create-trigger" type="button">＋ Новый набор</button><a class="outline small" href="' + esc(pack.link) + '" target="_blank" rel="noopener noreferrer">Открыть в Telegram ↗</a></div>' +
        '<input type="file" id="sticker-add-file" accept="image/png,image/webp,image/jpeg" hidden></section>' : '<section class="sticker-studio-no-packs"><div class="sticker-empty-icon">✧</div><div><b>Пока нет стикер-паков</b><p>Создай набор прямо здесь или добавь первый стикер через команду <code>.sticker</code> в Telegram Business.</p></div><button class="primary small" id="sticker-create-trigger" type="button">Создать набор</button></section>';
      const overview = pack ? '<section class="sticker-studio-overview">' +
        '<div class="sticker-studio-overview-main"><div class="sticker-pack-icon">✧</div><div class="sticker-studio-title"><span class="eyebrow">TELEGRAM STICKER SET</span><h2>' + esc(pack.title) + '</h2><small>' + Number(pack.sticker_count || stickers.length) + ' стикеров · синхронизация включена</small></div></div>' +
        '<form id="sticker-pack-title-form"><label>Название набора<input name="title" maxlength="48" value="' + esc(baseTitle) + '" required></label><button class="outline small" type="submit">Сохранить название</button></form>' +
        '<div class="sticker-attribution-setting ' + (pack.remove_bot_attribution ? 'is-active' : '') + '"><div><b>Подпись FLAMEXBOT</b><small>' + (pack.remove_bot_attribution ? 'Видимая подпись удалена для этого набора.' : 'Убрать «by @flamexgame» из названия набора.') + '</small></div>' +
        (pack.remove_bot_attribution ? '<span class="sticker-paid-status">Активно</span>' : '<button class="primary small" id="sticker-attribution-buy" type="button">Убрать · 30 ⭐</button>') + '</div>' +
        '<p class="sticker-studio-note">Технический адрес набора в Telegram сохраняет обязательный суффикс <code>_by_flamexgame</code>; платная функция меняет только видимое название.</p>' +
        '</section>' : '';
      const collection = pack ? '<div class="sticker-studio-section-head"><div><span class="eyebrow">COLLECTION</span><h2>Стикеры <span>' + stickers.length + '</span></h2></div><small>Эмодзи, поиск, порядок и удаление</small></div>' +
        '<div class="sticker-studio-grid">' + (cards || '<div class="sticker-studio-empty">В этом наборе пока нет стикеров.</div>') + '</div>' : '';
      host.innerHTML = studioHead + createPanel + selectedActions + overview + collection +
        '<p class="sticker-studio-footnote">Изменения применяются напрямую в Telegram. Для одного обычного набора доступно до 120 стикеров.</p>';
      host.querySelector('#sticker-pack-refresh')?.addEventListener('click', load);
      host.querySelector('#sticker-create-trigger')?.addEventListener('click', () => {
        const panel = host.querySelector('#sticker-create-panel');
        if (panel) { panel.hidden = false; panel.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      });
      host.querySelector('#sticker-create-close')?.addEventListener('click', () => {
        const panel = host.querySelector('#sticker-create-panel');
        if (panel) panel.hidden = true;
      });
      host.querySelector('#sticker-pack-select')?.addEventListener('change', event => {
        state.selectedStickerPackId = event.currentTarget.value || null;
        load();
      });
      host.querySelector('#sticker-add-trigger')?.addEventListener('click', () => host.querySelector('#sticker-add-file')?.click());
      host.querySelector('#sticker-add-file')?.addEventListener('change', event => {
        const file = event.currentTarget.files?.[0];
        if (file) upload('add', file);
        event.currentTarget.value = '';
      });
      host.querySelector('#sticker-create-form')?.addEventListener('submit', async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = new FormData(form);
        const title = String(values.get('title') || '').trim();
        const file = values.get('sticker_file');
        if (!(file instanceof File) || !file.size) { toast('Выбери изображение первого стикера'); return; }
        const button = form.querySelector('button[type="submit"]');
        button.disabled = true; button.textContent = 'Создаём…';
        await upload('create', file, title);
        if (button.isConnected) { button.disabled = false; button.textContent = 'Создать набор'; }
      });
      host.querySelector('#sticker-pack-title-form')?.addEventListener('submit', async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const button = form.querySelector('button[type="submit"]');
        const title = String(new FormData(form).get('title') || '').trim();
        if (!title) return;
        button.disabled = true; button.textContent = 'Сохраняем…';
        try { await requestStickerPack('rename', { pack_id: pack.id, title }); toast('Название обновлено'); await load(); }
        catch (error) { toast(error.message || 'Не удалось переименовать набор'); }
        finally { if (button.isConnected) { button.disabled = false; button.textContent = 'Сохранить название'; } }
      });
      host.querySelector('#sticker-attribution-buy')?.addEventListener('click', async event => {
        const button = event.currentTarget;
        const webApp = window.Telegram?.WebApp;
        if (!webApp?.openInvoice) { toast('Оплату Stars можно открыть только внутри Telegram Mini App.'); return; }
        button.disabled = true; button.textContent = 'Создаём счёт…';
        try {
          const invoice = await requestStickerPack('purchase_attribution', { pack_id: pack.id });
          if (invoice.already_active) { toast('Подпись уже отключена'); await load(); return; }
          webApp.HapticFeedback?.impactOccurred?.('light');
          webApp.openInvoice(invoice.invoice_url, status => {
            if (status === 'paid') {
              toast('Telegram подтвердил оплату. Обновляю статус покупки…');
              load();
              window.setTimeout(() => { if (host.isConnected) load(); }, 1500);
              window.setTimeout(() => { if (host.isConnected) load(); }, 4000);
            } else if (status === 'cancelled') {
              toast('Оплата отменена');
              button.disabled = false; button.textContent = 'Убрать · 30 ⭐';
            } else if (status === 'failed') {
              toast('Telegram не завершил оплату. Повторного списания не было.');
              button.disabled = false; button.textContent = 'Убрать · 30 ⭐';
            }
          });
        } catch (error) {
          toast(error.message || 'Не удалось создать счёт Stars');
          button.disabled = false; button.textContent = 'Убрать · 30 ⭐';
        }
      });
      host.querySelectorAll('[data-sticker-edit]').forEach(form => form.addEventListener('submit', async event => {
        event.preventDefault();
        const target = event.currentTarget;
        const button = target.querySelector('button[type="submit"]');
        const values = new FormData(target);
        const emojiList = String(values.get('emoji_list') || '').split(/[\s,]+/).map(value => value.trim()).filter(Boolean);
        const keywords = String(values.get('keywords') || '').split(',').map(value => value.trim()).filter(Boolean);
        button.disabled = true; button.textContent = 'Сохраняем…';
        try { await requestStickerPack('edit', { pack_id: pack.id, file_id: target.dataset.stickerEdit, emoji_list: emojiList, keywords }); toast('Стикер обновлён'); }
        catch (error) { toast(error.message || 'Не удалось сохранить стикер'); }
        finally { if (button.isConnected) { button.disabled = false; button.textContent = 'Сохранить'; } }
      }));
      host.querySelectorAll('[data-sticker-move]').forEach(button => button.addEventListener('click', async () => {
        const position = Number(button.dataset.position) + Number(button.dataset.stickerMove);
        button.disabled = true;
        try { await requestStickerPack('move', { pack_id: pack.id, file_id: button.dataset.stickerId, position }); await load(); }
        catch (error) { toast(error.message || 'Не удалось изменить порядок'); }
        finally { if (button.isConnected) button.disabled = false; }
      }));
      host.querySelectorAll('[data-sticker-delete]').forEach(button => button.addEventListener('click', async () => {
        if (!confirm('Удалить этот стикер из набора Telegram?')) return;
        button.disabled = true;
        try { await requestStickerPack('delete', { pack_id: pack.id, file_id: button.dataset.stickerDelete }); toast('Стикер удалён'); await load(); }
        catch (error) { toast(error.message || 'Не удалось удалить стикер'); }
        finally { if (button.isConnected) button.disabled = false; }
      }));
      if (pack && stickers.length) {
        const sessionResult = await supabase.auth.getSession();
        const accessToken = sessionResult.data?.session?.access_token;
        const loadPreview = async container => {
          if (!container?.isConnected || container.dataset.loading === '1') return;
          container.dataset.loading = '1'; container.classList.remove('preview-failed');
          try {
            if (!accessToken) throw new Error('Сессия истекла. Войди в FLAMEXBOT заново.');
            const media = await fetchStickerPreview(container.dataset.stickerPreview, container.dataset.stickerUniqueId, container.dataset.stickerPackId, accessToken);
            if (container.isConnected) await mountStickerMedia(container, media, container.dataset.stickerFormat);
          } catch (error) {
            console.warn('Sticker preview request failed:', error?.message || error);
            if (container.isConnected) showStickerPreviewError(container, error?.message || 'Не удалось загрузить стикер.');
          } finally { if (container.isConnected) delete container.dataset.loading; }
        };
        const previewImages = Array.from(host.querySelectorAll('[data-sticker-preview]'));
        host.addEventListener('flamex-preview-retry', event => {
          const container = event.target;
          if (container?.matches?.('[data-sticker-preview]')) loadPreview(container);
        });
        if ('IntersectionObserver' in window) {
          stickerPreviewObserver = new IntersectionObserver(entries => {
            for (const entry of entries) {
              if (!entry.isIntersecting) continue;
              stickerPreviewObserver?.unobserve(entry.target);
              loadPreview(entry.target);
            }
          }, { rootMargin: '220px 0px', threshold: 0.01 });
          previewImages.forEach(image => stickerPreviewObserver.observe(image));
        } else {
          let previewIndex = 0;
          const workers = Array.from({ length: Math.min(4, stickers.length) }, async () => {
            while (previewIndex < stickers.length && host.isConnected) {
              const image = previewImages[previewIndex++];
              if (image) await loadPreview(image);
            }
          });
          await Promise.all(workers);
        }
      }
    } catch (error) {
      host.innerHTML = '<div class="empty-state"><b>Не удалось загрузить стикер-паки</b><p>' + esc(error.message || 'Проверь соединение и попробуй снова.') + '</p><button class="outline" type="button" id="sticker-pack-retry">Повторить</button></div>';
      host.querySelector('#sticker-pack-retry')?.addEventListener('click', load);
    } finally {
      loading = false;
      if (refreshQueued) { refreshQueued = false; queueMicrotask(() => load()); }
    }
  };
  await load();
  state.stickerPackRefreshTimer = setInterval(() => {
    if (!host.isConnected || state.page !== 'sticker_pack') {
      clearInterval(state.stickerPackRefreshTimer); state.stickerPackRefreshTimer = null; return;
    }
    const editing = host.querySelector('input:focus, textarea:focus, select:focus');
    if (!document.hidden && !editing) load();
  }, 30000);
}


async function requestGroupStickerPack(action, body = {}) {
  const initData = window.Telegram?.WebApp?.initData || '';
  if (!initData) throw new Error('Открой Mini App по ссылке из группового чата Telegram.');
  const { data, error } = await supabase.functions.invoke('flamexbot-group-stickers', {
    body: { action, initData, ...body },
  });
  if (error || data?.error) throw new Error(data?.error || error?.message || 'Не удалось выполнить действие группового стикер-пака.');
  return data;
}
async function uploadGroupStickerPackFile(action, file, body = {}) {
  const prepared = await prepareStickerUpload(file);
  const sessionResult = await supabase.auth.getSession();
  const accessToken = sessionResult.data?.session?.access_token;
  if (!accessToken) throw new Error('Сессия истекла. Войди в FLAMEXBOT заново.');
  const form = new FormData();
  form.set('action', action);
  form.set('initData', window.Telegram?.WebApp?.initData || '');
  for (const [key, value] of Object.entries(body)) {
    form.set(key, typeof value === 'string' ? value : JSON.stringify(value));
  }
  form.set('sticker_file', prepared, prepared.name);
  const response = await fetch(SUPABASE_URL + '/functions/v1/flamexbot-group-stickers', {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + accessToken },
    body: form,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result?.error) throw new Error(result?.error || 'Telegram не принял изображение.');
  return result;
}
async function fetchGroupStickerPreview(fileUniqueId, accessToken) {
  const key = String(state.groupStickerContext?.chatInstance || '') + ':' + fileUniqueId;
  const cached = state.groupStickerPreviewUrls.get(key);
  if (cached?.url && cached?.blob) return cached;
  const response = await fetch(SUPABASE_URL + '/functions/v1/flamexbot-group-stickers', {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + accessToken },
    body: JSON.stringify({ action: 'preview', initData: window.Telegram?.WebApp?.initData || '', file_unique_id: fileUniqueId }),
  });
  if (!response.ok) { const error = await response.json().catch(() => ({})); throw new Error(error.error || 'Не удалось загрузить стикер (' + response.status + ').'); }
  const blob = await response.blob();
  const contentType = String(response.headers.get('content-type') || blob.type || '').split(';')[0].trim().toLowerCase();
  if (!blob.size || (!contentType.startsWith('image/') && contentType !== 'video/webm' && contentType !== 'application/x-tgsticker' && contentType !== 'application/gzip')) throw new Error('Telegram вернул пустой файл или неподдерживаемый MIME-тип.');
  const media = { url: URL.createObjectURL(blob), blob, contentType, format: contentType === 'video/webm' ? 'video' : contentType.includes('tgsticker') || contentType === 'application/gzip' ? 'animated' : 'static' };
  state.groupStickerPreviewUrls.set(key, media);
  return media;
}
async function renderGroupStickerStudio(host) {
  if (!state.groupStickerContext) {
    host.innerHTML = '<div class="empty-state"><b>Нет группового контекста Telegram</b><p>Вызови <code>@Flamexgame</code> в нужной группе и открой групповое пространство по кнопке из inline-результата.</p></div>';
    return;
  }
  host.innerHTML = '<div class="group-sticker-loading"><span class="loader-mark"><i></i><b></b></span><div><b>Открываем групповое пространство</b><small>Проверяем подпись Telegram и синхронизируем пак</small></div></div>';
  let loading = false;
  let queued = false;
  let previewObserver = null;
  let refreshTimer = null;
  const setBusy = value => host.querySelectorAll('button').forEach(button => { button.disabled = value; });
  const load = async () => {
    if (!host.isConnected || state.page !== 'group_stickers') return;
    if (loading) { queued = true; return; }
    loading = true;
    previewObserver?.disconnect();
    try {
      const result = await requestGroupStickerPack('get');
      const workspace = result.workspace;
      const stickers = result.stickers || [];
      const members = result.members || [];
      const history = result.history || [];
      const current = workspace.current_user || {};
      const manager = current.can_manage === true;
      const editor = manager || current.is_editor === true;
      const canAdd = current.can_add === true;
      const canDelete = current.can_delete === true;
      const stickerLink = workspace.sticker_set_link || '';
      const cardHtml = stickers.map((sticker, index) => {
        const emojis = (sticker.emoji_list || ['✨']).join(' ');
        const words = (sticker.keywords || []).join(', ');
        const formatLabel = sticker.format === 'animated' ? 'АНИМАЦИЯ · TGS' : sticker.format === 'video' ? 'ВИДЕО · WEBM' : 'СТАТИЧНЫЙ · WEBP';
        return '<article class="group-sticker-card" data-sticker-format="' + esc(sticker.format || 'static') + '">' +
          '<div class="group-sticker-preview sticker-preview-media" data-group-preview="' + esc(sticker.file_unique_id) + '" data-sticker-format="' + esc(sticker.format || 'static') + '"><span>✧</span><span class="sticker-format-tag">' + formatLabel + '</span><small>#' + (index + 1) + '</small></div>' +
          '<form class="group-sticker-edit" data-group-edit="' + esc(sticker.file_unique_id) + '">' +
          '<label>Эмодзи<input name="emoji_list" maxlength="160" value="' + esc(emojis) + '"></label>' +
          '<label>Ключевые слова<input name="keywords" maxlength="64" value="' + esc(words) + '"></label>' +
          (editor ? '<button class="outline small" type="submit">Сохранить</button>' : '<small class="group-sticker-readonly">Редактирование доступно редакторам</small>') +
          '</form><div class="group-sticker-actions">' +
          (editor ? '<button class="outline small" type="button" data-group-move="-1" data-id="' + esc(sticker.file_unique_id) + '" data-position="' + index + '" ' + (index === 0 ? 'disabled' : '') + '>↑</button><button class="outline small" type="button" data-group-move="1" data-id="' + esc(sticker.file_unique_id) + '" data-position="' + index + '" ' + (index === stickers.length - 1 ? 'disabled' : '') + '>↓</button>' : '') +
          (canDelete ? '<button class="danger small" type="button" data-group-delete="' + esc(sticker.file_unique_id) + '">Удалить</button>' : '') +
          '</div></article>';
      }).join('');
      const memberHtml = members.map(item => {
        const labels = [];
        if (item.is_workspace_creator) labels.push('Создатель пространства');
        if (item.is_pack_owner) labels.push('Владелец пака');
        if (item.role === 'editor') labels.push('Редактор');
        if (!labels.length) labels.push('Участник');
        return '<div class="group-sticker-member">' + avatar(item.photo_url, item.display_name) +
          '<div><b>' + esc(item.display_name) + '</b><small>' + esc(labels.join(' · ')) + (item.username ? ' · @' + esc(item.username) : '') + '</small></div>' +
          (manager && !item.is_workspace_creator && !item.is_pack_owner ? '<select data-group-role="' + esc(item.telegram_user_id) + '"><option value="participant" ' + (item.role === 'participant' ? 'selected' : '') + '>Участник</option><option value="editor" ' + (item.role === 'editor' ? 'selected' : '') + '>Редактор</option></select>' : '') +
          '</div>';
      }).join('');
      const historyHtml = history.slice(0, 20).map(item =>
        '<div class="group-sticker-history-row"><span>' + (item.action === 'sticker_added' ? '＋' : item.action === 'sticker_removed' ? '−' : item.action === 'role_changed' ? '♙' : '✦') +
        '</span><div><b>' + esc(({workspace_created:'Создано пространство',pack_created:'Создан стикер-пак',sticker_added:'Добавлен стикер',sticker_removed:'Удалён стикер',sticker_moved:'Изменён порядок',settings_changed:'Обновлены настройки',role_changed:'Изменена роль'})[item.action] || 'Обновление') +
        '</b><small>' + esc(item.actor_telegram_user_id) + ' · ' + esc(formatMskDateTime(item.created_at)) + '</small></div></div>'
      ).join('');
      const noPack = workspace.pack_status !== 'active';
      host.innerHTML =
        '<div class="group-sticker-head"><div><div class="eyebrow">FLAMEXBOT / GROUP WORKSPACE</div><h1>Групповой стикер-пак</h1><p>Совместное пространство · ' + esc(workspace.chat_type) + '</p></div><button class="outline small" id="group-sticker-refresh" type="button">↻ Обновить</button></div>' +
        '<section class="group-sticker-overview"><div class="group-sticker-overview-main"><div class="group-sticker-icon">👥</div><div><span class="eyebrow">ОБЩЕЕ ПРОСТРАНСТВО</span><h2>' + esc(workspace.title) + '</h2><small>' + members.length + ' участников · ' + stickers.length + ' стикеров · ревизия #' + Number(workspace.revision || 1) + '</small></div></div>' +
        '<form id="group-workspace-title-form"><label>Название пространства<input name="title" maxlength="80" value="' + esc(workspace.title) + '" ' + (manager ? '' : 'disabled') + '></label>' + (manager ? '<button class="outline small" type="submit">Сохранить</button>' : '') + '</form>' +
        '<div class="group-sticker-toolbar">' +
        (workspace.invite_url ? '<button class="outline small" id="group-sticker-share" type="button">↗ Поделиться</button><a class="outline small" href="' + esc(workspace.invite_url) + '" target="_blank" rel="noopener noreferrer">Ссылка Mini App ↗</a>' : '<span class="group-sticker-readonly">Приглашения отключены настройками</span>') +
        (stickerLink ? '<a class="outline small" href="' + esc(stickerLink) + '" target="_blank" rel="noopener noreferrer">Открыть пак в Telegram</a>' : '') +
        '</div>' +
        '<p class="group-sticker-note">Telegram передаёт подписанный контекст группы, но без добавления бота мы не получаем список участников и не подтверждаем их роли администраторов.</p></section>' +
        (noPack ? '<section class="group-sticker-create"><div><span class="eyebrow">CREATE SHARED PACK</span><h2>Создай общий стикер-пак</h2><p>Первый участник, создавший набор, станет его владельцем в Telegram. Остальные смогут добавлять стикеры по правилам пространства.</p></div><form id="group-sticker-create-form"><label>Название пака<input name="title" maxlength="56" placeholder="Например, Наши мемы" required></label><label>Первый стикер<input name="sticker_file" type="file" accept="image/png,image/webp,image/jpeg" required></label><label>Эмодзи<input name="emoji" value="✨" maxlength="16"></label><button class="primary" type="submit">Создать общий пак</button></form></section>' :
        '<section class="group-sticker-toolbar group-sticker-add"><div><b>' + esc(workspace.expected_title || 'Групповой стикер-пак') + '</b><small>Владелец Telegram-пака: ' + esc(workspace.owner_display_name || workspace.owner_telegram_id || 'неизвестен') + '</small></div>' +
        (canAdd ? '<button class="primary small" id="group-sticker-add-trigger" type="button">＋ Добавить стикер</button>' : '<span class="group-sticker-readonly">Добавление ограничено настройками</span>') +
        (manager ? '<button class="outline small" id="group-sticker-rename-pack" type="button">Переименовать пак</button>' : '') +
        '<input type="file" id="group-sticker-add-file" accept="image/png,image/webp,image/jpeg" hidden></section>' +
        '<div class="group-sticker-section-head"><div><span class="eyebrow">SHARED COLLECTION</span><h2>Стикеры <b>' + stickers.length + '</b></h2></div><small>Один пак для всей группы</small></div>' +
        '<div class="group-sticker-grid">' + (cardHtml || '<div class="group-sticker-empty">Пока нет стикеров.</div>') + '</div>') +
        '<div class="group-sticker-columns"><section class="group-sticker-panel"><div class="group-sticker-panel-head"><div><span class="eyebrow">MEMBERS</span><h2>Участники <b>' + members.length + '</b></h2></div></div>' +
        '<div class="group-sticker-member-list">' + (memberHtml || '<small>Участников пока нет.</small>') + '</div></section>' +
        '<section class="group-sticker-panel"><div class="group-sticker-panel-head"><div><span class="eyebrow">ACCESS CONTROL</span><h2>Настройки доступа</h2></div></div>' +
        (manager ? '<div class="group-sticker-settings">' +
          '<label><span><b>Разрешить добавление</b><small>Участники могут добавлять новые стикеры</small></span><input type="checkbox" data-group-setting="members_can_add" ' + (workspace.members_can_add ? 'checked' : '') + '></label>' +
          '<label><span><b>Разрешить удаление</b><small>Участники могут удалять стикеры из пака</small></span><input type="checkbox" data-group-setting="members_can_delete" ' + (workspace.members_can_delete ? 'checked' : '') + '></label>' +
          '<label><span><b>Разрешить приглашения</b><small>Участники могут делиться ссылкой пространства</small></span><input type="checkbox" data-group-setting="members_can_invite" ' + (workspace.members_can_invite ? 'checked' : '') + '></label></div>' :
          '<p class="group-sticker-readonly">Настройки меняют создатель пространства или владелец стикер-пака.</p>') +
        '</section></div>' +
        '<section class="group-sticker-panel group-sticker-history"><div class="group-sticker-panel-head"><div><span class="eyebrow">ACTIVITY</span><h2>История изменений</h2></div></div>' + (historyHtml || '<small>История пока пуста.</small>') + '</section>' +
        '<p class="group-sticker-footnote">Доступ выдаётся по Telegram-подписанному групповому контексту и привязанному аккаунту FLAMEXBOT. Статус администратора Telegram-группы здесь не предполагается и не подделывается.</p>';

      host.querySelector('#group-sticker-refresh')?.addEventListener('click', load);
      host.querySelector('#group-sticker-share')?.addEventListener('click', async () => {
        const url = workspace.invite_url;
        try { await navigator.clipboard.writeText(url); toast('Ссылка скопирована. Отправь её в эту группу.'); }
        catch { window.prompt('Скопируй ссылку и отправь её в группу', url); }
      });
      host.querySelector('#group-workspace-title-form')?.addEventListener('submit', async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const button = form.querySelector('button');
        const title = String(new FormData(form).get('title') || '').trim();
        if (!title) return;
        button.disabled = true;
        try { await requestGroupStickerPack('rename_workspace', { title }); toast('Название пространства обновлено'); await load(); }
        catch (error) { toast(error.message || 'Не удалось изменить название'); }
        finally { if (button.isConnected) button.disabled = false; }
      });
      host.querySelector('#group-sticker-create-form')?.addEventListener('submit', async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = new FormData(form);
        const file = values.get('sticker_file');
        if (!(file instanceof File) || !file.size) { toast('Выбери изображение первого стикера'); return; }
        const button = form.querySelector('button[type="submit"]');
        button.disabled = true;
        button.textContent = 'Создаём…';
        try {
          await uploadGroupStickerPackFile('create_pack', file, {
            title: String(values.get('title') || ''),
            emoji_list: [String(values.get('emoji') || '✨')],
          });
          toast('Общий стикер-пак создан');
          await load();
        } catch (error) { toast(error.message || 'Не удалось создать групповой пак'); }
        finally { if (button.isConnected) { button.disabled = false; button.textContent = 'Создать общий пак'; } }
      });
      host.querySelector('#group-sticker-add-trigger')?.addEventListener('click', () => host.querySelector('#group-sticker-add-file')?.click());
      host.querySelector('#group-sticker-add-file')?.addEventListener('change', async event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!file) return;
        setBusy(true);
        try {
          const added = await uploadGroupStickerPackFile('add', file, { emoji_list: ['✨'] });
          toast(added.duplicate ? 'Этот стикер уже есть в общем паке' : 'Стикер добавлен для всех участников');
          await load();
        } catch (error) { toast(error.message || 'Не удалось добавить стикер'); }
        finally { setBusy(false); }
      });
      host.querySelector('#group-sticker-rename-pack')?.addEventListener('click', async () => {
        const title = prompt('Новое название группового стикер-пака', workspace.expected_title || '');
        if (title === null || !title.trim()) return;
        try { await requestGroupStickerPack('rename_pack', { title }); toast('Название пака обновлено'); await load(); }
        catch (error) { toast(error.message || 'Не удалось переименовать пак'); }
      });
      host.querySelectorAll('[data-group-setting]').forEach(input => input.addEventListener('change', async event => {
        const control = event.currentTarget;
        try {
          await requestGroupStickerPack('settings', { [control.dataset.groupSetting]: control.checked });
          toast('Настройка доступа обновлена');
        } catch (error) { control.checked = !control.checked; toast(error.message || 'Не удалось изменить доступ'); }
      }));
      host.querySelectorAll('[data-group-role]').forEach(select => select.addEventListener('change', async event => {
        const control = event.currentTarget;
        try {
          await requestGroupStickerPack('promote', { telegram_user_id: control.dataset.groupRole, role: control.value });
          toast('Роль участника обновлена');
          await load();
        } catch (error) { toast(error.message || 'Не удалось изменить роль'); await load(); }
      }));
      host.querySelectorAll('[data-group-edit]').forEach(form => form.addEventListener('submit', async event => {
        event.preventDefault();
        const target = event.currentTarget;
        const values = new FormData(target);
        const emojiList = String(values.get('emoji_list') || '').split(/[\s,]+/).filter(Boolean);
        const keywords = String(values.get('keywords') || '').split(',').map(value => value.trim()).filter(Boolean);
        const button = target.querySelector('button[type="submit"]');
        button.disabled = true;
        try {
          await requestGroupStickerPack('edit', { file_unique_id: target.dataset.groupEdit, emoji_list: emojiList, keywords });
          toast('Стикер обновлён');
        } catch (error) { toast(error.message || 'Не удалось обновить стикер'); }
        finally { if (button.isConnected) button.disabled = false; }
      }));
      host.querySelectorAll('[data-group-move]').forEach(button => button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          await requestGroupStickerPack('move', {
            file_unique_id: button.dataset.id,
            position: Number(button.dataset.position) + Number(button.dataset.groupMove),
          });
          await load();
        } catch (error) { toast(error.message || 'Не удалось изменить порядок'); }
        finally { if (button.isConnected) button.disabled = false; }
      }));
      host.querySelectorAll('[data-group-delete]').forEach(button => button.addEventListener('click', async () => {
        if (!confirm('Удалить стикер из общего пака для всех участников?')) return;
        button.disabled = true;
        try {
          await requestGroupStickerPack('delete', { file_unique_id: button.dataset.groupDelete });
          toast('Стикер удалён из общего пака');
          await load();
        } catch (error) { toast(error.message || 'Не удалось удалить стикер'); }
        finally { if (button.isConnected) button.disabled = false; }
      }));
      if (stickers.length) {
        const sessionResult = await supabase.auth.getSession();
        const accessToken = sessionResult.data?.session?.access_token;
        const loadPreview = async container => {
          if (!container?.isConnected || container.dataset.loading === '1') return;
          container.dataset.loading = '1'; container.classList.remove('preview-failed');
          try {
            if (!accessToken) throw new Error('Сессия истекла. Войди в FLAMEXBOT заново.');
            const media = await fetchGroupStickerPreview(container.dataset.groupPreview, accessToken);
            if (container.isConnected) await mountStickerMedia(container, media, container.dataset.stickerFormat);
          } catch (error) {
            console.warn('Group sticker preview request failed:', error?.message || error);
            if (container.isConnected) showStickerPreviewError(container, error?.message || 'Не удалось загрузить стикер.');
          } finally { if (container.isConnected) delete container.dataset.loading; }
        };
        const images = Array.from(host.querySelectorAll('[data-group-preview]'));
        host.addEventListener('flamex-preview-retry', event => {
          const container = event.target;
          if (container?.matches?.('[data-group-preview]')) loadPreview(container);
        });
        if ('IntersectionObserver' in window) {
          previewObserver = new IntersectionObserver(entries => entries.forEach(entry => {
            if (entry.isIntersecting) { previewObserver.unobserve(entry.target); loadPreview(entry.target); }
          }), { rootMargin: '220px 0px', threshold: 0.01 });
          images.forEach(image => previewObserver.observe(image));
        } else {
          let index = 0;
          const workers = Array.from({ length: Math.min(4, images.length) }, async () => {
            while (index < images.length && host.isConnected) await loadPreview(images[index++]);
          });
          await Promise.all(workers);
        }
      }
    } catch (error) {
      host.innerHTML = '<div class="empty-state"><b>Не удалось открыть групповой стикер-пак</b><p>' + esc(error.message || 'Открой Mini App по ссылке из группы Telegram.') + '</p><button class="outline" type="button" id="group-sticker-retry">Повторить</button></div>';
      host.querySelector('#group-sticker-retry')?.addEventListener('click', load);
    } finally {
      loading = false;
      if (queued) { queued = false; queueMicrotask(load); }
    }
  };
  await load();
  refreshTimer = window.setInterval(() => {
    if (!host.isConnected || state.page !== 'group_stickers') { window.clearInterval(refreshTimer); return; }
    const editing = host.querySelector('input:focus,textarea:focus,select:focus');
    if (!document.hidden && !editing) load();
  }, 20_000);
}

async function renderWallet(host) {
  const uid=state.session.user.id;
  const [walletResult,txResult,donationSummaryResult,donationHistoryResult,donationPrefsResult,donorBoardResult]=await Promise.all([
    supabase.from('flamexbot_wallets').select('balance').eq('user_id',uid).maybeSingle(),
    supabase.from('flamexbot_wallet_transactions').select('id,amount,reason,source,created_at').eq('user_id',uid).order('created_at',{ascending:false}).limit(25),
    supabase.rpc('get_flamexbot_donation_summary'),
    supabase.from('flamexbot_donations').select('id,stars_amount,paid_at').eq('status','paid').order('paid_at',{ascending:false}).limit(10),
    supabase.from('flamexbot_donation_preferences').select('allow_public_name').eq('user_id',uid).maybeSingle(),
    supabase.rpc('get_flamexbot_public_donors')
  ]);
  const balance=Number(walletResult.data?.balance||0);
  const donationSummary=donationSummaryResult.data||{total_stars:0,current_title:null,titles:[]};
  const totalDonated=Math.max(0,Number(donationSummary.total_stars)||0);
  const donationTitles=Array.isArray(donationSummary.titles)?donationSummary.titles:[];
  const nextTitle=donationTitles.find(item=>!item.unlocked);
  const titleProgress=nextTitle?Math.min(100,Math.round(totalDonated/Math.max(1,Number(nextTitle.threshold_stars))*100)):100;
  const donationRows=donationHistoryResult.data||[];
  const donorRows=donorBoardResult.data||[];
  const donationErrors=[donationSummaryResult.error,donationHistoryResult.error,donationPrefsResult.error].filter(Boolean);
  host.innerHTML=`<div class="page-heading"><div class="eyebrow">FLAMEXBOT WALLET</div><h1>Баланс 🪙</h1><p class="muted">Твои монеты, пополнения и покупки внутри FLAMEXBOT.</p></div>
    <section class="business-card wallet-balance-card"><small>ТЕКУЩИЙ БАЛАНС</small><strong>${balance.toLocaleString('ru-RU')} <span>монет</span></strong><p>1 Telegram Star = 2 монеты</p></section>
    <section class="business-card"><div class="eyebrow">ПОПОЛНЕНИЕ ЧЕРЕЗ TELEGRAM STARS</div><h3>Выбери количество звёзд</h3><form id="wallet-topup-form" class="wallet-topup-form"><label>Звёзды<input name="stars" type="number" min="5" max="5000" step="1" value="50" required></label><div class="wallet-conversion" id="wallet-conversion">Ты получишь 100 монет</div><button class="primary" type="submit">Создать счёт в Telegram ⭐</button></form><small class="muted">Оплата проводится через официальный счёт Telegram Stars. После подтверждения монеты автоматически поступят на баланс.</small></section>
    <section class="business-card donation-support-card">
      <div class="eyebrow">ПОДДЕРЖКА ПРОЕКТА</div><h3>Поддержать FLAMEXBOT ⭐</h3>
      <p class="muted">Добровольное пожертвование помогает развивать проект. За накопленную поддержку открываются постоянные титулы.</p>
      <div class="donation-total"><strong>${totalDonated.toLocaleString('ru-RU')} ⭐</strong><span>Всего поддержано</span></div>
      <div class="donation-current-title">${donationSummary.current_title?'<span class="donation-title-mark">✦</span><b>'+esc(donationSummary.current_title)+'</b>':'<span class="muted">Титул пока не открыт</span>'}</div>
      <div class="donation-title-list">${donationTitles.map(item=>{const threshold=Math.max(1,Number(item.threshold_stars)||1);const unlocked=item.unlocked===true;const progress=Math.min(100,Math.round(totalDonated/threshold*100));return `<div class="donation-title-row ${unlocked?'is-unlocked':''}"><span class="donation-title-icon">${unlocked?'✦':'◇'}</span><div class="donation-title-copy"><b>${esc(item.title)}</b><small>${threshold.toLocaleString('ru-RU')} ⭐ ${unlocked?'· получен':'· '+Math.min(totalDonated,threshold).toLocaleString('ru-RU')+'/'+threshold.toLocaleString('ru-RU')}</small><span class="donation-progress"><i style="width:${progress}%"></i></span></div><strong>${unlocked?'✓':threshold.toLocaleString('ru-RU')+' ⭐'}</strong></div>`}).join('')}</div>
      <form id="donation-form" class="wallet-topup-form donation-form"><label>Сумма пожертвования в ⭐<input name="stars" type="number" min="1" max="10000" step="1" value="10" required></label><button class="primary" type="submit">Поддержать через Telegram Stars</button></form>
      <label class="donation-privacy-setting"><input type="checkbox" id="donation-public-name" ${donationPrefsResult.data?.allow_public_name===true?'checked':''}><span><b>Разрешить показывать моё имя в публичном списке поддержавших</b><small>По умолчанию имя скрыто. Настройку можно изменить в любой момент.</small></span></label>
      <small class="muted">Пожертвование добровольное и не является покупкой подписки или игрового преимущества.</small>
      ${donationHistoryResult.error?'<p class="business-warning">Не удалось загрузить историю пожертвований.</p>':''}
${donationRows.length?'<div class="section-heading"><div><div class="eyebrow">ИСТОРИЯ ПОДДЕРЖКИ</div><h4>Последние пожертвования</h4></div></div><div class="payment-history-list">'+donationRows.map(item=>`<div class="payment-history-row"><div><b>Поддержка FLAMEXBOT</b><small>${formatMskDateTime(item.paid_at)}</small></div><strong class="wallet-credit">+${Number(item.stars_amount).toLocaleString('ru-RU')} ⭐</strong></div>`).join('')+'</div>':''}
      <div class="section-heading"><div><div class="eyebrow">PUBLIC THANKS</div><h4>Список поддержавших</h4></div></div>
      <div class="donation-donor-list">${donorRows.map(row=>`<div class="donation-donor-row">${avatar(row.avatar_url,row.display_name,'avatar-sm')}<b>${esc(row.display_name)}</b><strong>${Number(row.total_stars||0).toLocaleString('ru-RU')} ⭐</strong></div>`).join('')||'<div class="empty-state">Пока никто не включил публичное отображение имени.</div>'}</div>
      ${donorBoardResult.error?'<p class="business-warning">Не удалось загрузить публичный список поддержавших.</p>':''}
      ${donationErrors.length?'<p class="business-warning">Часть данных о поддержке временно недоступна.</p>':''}
    </section>
    ${state.isAdmin?`<section class="business-card"><div class="eyebrow">УПРАВЛЕНИЕ БАЛАНСОМ</div><h3>Начислить или списать монеты</h3><form id="admin-wallet-form" class="wallet-topup-form"><label>Telegram ID пользователя<input name="telegram_id" inputmode="numeric" placeholder="Например, 123456789" required></label><label>Количество монет<input name="amount" type="number" step="1" min="-1000000" max="1000000" required placeholder="Например, 500 или -100"></label><label>Причина<input name="reason" maxlength="240" placeholder="Бонус от владельца"></label><button class="primary" type="submit">Применить изменение</button></form></section>`:''}
    <section class="business-card"><div class="section-heading"><div><div class="eyebrow">ИСТОРИЯ ОПЕРАЦИЙ</div><h3>Последние движения</h3></div><span class="payment-history-count">${(txResult.data||[]).length}</span></div><div class="payment-history-list">${(txResult.data||[]).map(tx=>`<div class="payment-history-row"><div><b>${esc(tx.reason||'Операция')}</b><small>${formatMskDateTime(tx.created_at)} · ${esc(tx.source||'')}</small></div><strong class="${tx.amount>=0?'wallet-credit':'wallet-debit'}">${tx.amount>0?'+':''}${Number(tx.amount).toLocaleString('ru-RU')} 🪙</strong></div>`).join('')||'<div class="empty-state">Операций пока нет.</div>'}</div></section>
    ${walletResult.error||txResult.error?'<p class="business-warning">Не удалось загрузить баланс или историю.</p>':''}`;
  const starsInput=host.querySelector('[name="stars"]');
  const conversion=host.querySelector('#wallet-conversion');
  starsInput?.addEventListener('input',()=>{const n=Math.max(0,Math.floor(Number(starsInput.value)||0));conversion.textContent='Ты получишь '+(n*2).toLocaleString('ru-RU')+' монет';});
  host.querySelector('#wallet-topup-form')?.addEventListener('submit',async event=>{
    event.preventDefault();const button=event.currentTarget.querySelector('button[type="submit"]');button.disabled=true;button.textContent='Создаём счёт…';
    try{
      const stars=Math.floor(Number(new FormData(event.currentTarget).get('stars')));
      const {data,error}=await supabase.functions.invoke('create-wallet-invoice',{body:{stars}});
      if(error||data?.error)throw new Error(data?.error||error?.message||'Не удалось создать счёт');
      const webApp=window.Telegram?.WebApp;
      if(webApp?.openInvoice)webApp.openInvoice(data.invoice_url,status=>{if(status==='paid'){toast('Оплата получена. Обновляем баланс…');setTimeout(()=>renderWallet(host),1200);}else if(status==='failed')toast('Оплата не прошла.');});
      else if(webApp?.openLink)webApp.openLink(data.invoice_url);else window.location.href=data.invoice_url;
    }catch(error){toast(error?.message||'Ошибка пополнения');}
    finally{button.disabled=false;button.textContent='Создать счёт в Telegram ⭐';}
  });
  host.querySelector('#donation-form')?.addEventListener('submit',async event=>{
    event.preventDefault();const form=event.currentTarget,button=form.querySelector('button[type="submit"]');
    const stars=Math.floor(Number(new FormData(form).get('stars')));
    if(!Number.isSafeInteger(stars)||stars<1||stars>10000){toast('Укажи сумму от 1 до 10 000 ⭐.');return;}
    button.disabled=true;button.textContent='Создаём счёт…';
    try{
      const {data,error}=await supabase.functions.invoke('create-donation-invoice',{body:{stars}});
      if(error||data?.error)throw new Error(data?.error||error?.message||'Не удалось создать счёт');
      const webApp=window.Telegram?.WebApp;
      if(webApp?.openInvoice)webApp.openInvoice(data.invoice_url,status=>{if(status==='paid'){toast('Спасибо за поддержку! Обновляем титулы…');setTimeout(()=>renderWallet(host),1200);}else if(status==='failed')toast('Оплата не прошла.');});
      else if(webApp?.openLink)webApp.openLink(data.invoice_url);else window.location.href=data.invoice_url;
    }catch(error){toast(error?.message||'Не удалось создать счёт пожертвования');}
    finally{button.disabled=false;button.textContent='Поддержать через Telegram Stars';}
  });
  host.querySelector('#donation-public-name')?.addEventListener('change',async event=>{
    const checkbox=event.currentTarget;checkbox.disabled=true;
    try{
      const {error}=await supabase.from('flamexbot_donation_preferences').upsert({user_id:uid,allow_public_name:checkbox.checked,updated_at:new Date().toISOString()},{onConflict:'user_id'});
      if(error)throw error;toast(checkbox.checked?'Публичное отображение имени разрешено.':'Публичное отображение имени отключено.');
    }catch(error){checkbox.checked=!checkbox.checked;toast(error?.message||'Не удалось сохранить настройку приватности.');}
    finally{checkbox.disabled=false;}
  });
  host.querySelector('#admin-wallet-form')?.addEventListener('submit',async event=>{
    event.preventDefault();const fd=new FormData(event.currentTarget);const telegramId=String(fd.get('telegram_id')||'').trim();const amount=Number(fd.get('amount'));const reason=String(fd.get('reason')||'Изменение баланса владельцем').trim();
    if(!/^[0-9]{5,20}$/.test(telegramId)||!Number.isSafeInteger(amount)||amount===0){toast('Проверь Telegram ID и количество монет.');return;}
    const button=event.currentTarget.querySelector('button');button.disabled=true;
    try{
      const {data:matches,error:profileError}=await supabase.rpc('admin_list_flamexbot_users',{p_search:telegramId,p_verified:'all',p_premium:'all',p_banned:'all',p_limit:5,p_offset:0});
      if(profileError)throw profileError;const profile=(matches||[]).find(item=>String(item.telegram_id||'')===telegramId);
      if(!profile)throw new Error('Пользователь с таким Telegram ID не найден.');
      const {data,error}=await supabase.rpc('admin_adjust_flamexbot_balance',{p_user_id:profile.id,p_amount:amount,p_reason:reason});
      if(error)throw error;toast('Баланс изменён. Новый баланс: '+data+' монет.');await renderWallet(host);
    }catch(error){toast(error?.message||'Не удалось изменить баланс');}
    finally{button.disabled=false;}
  });
}


async function renderAbout(host) {
  host.innerHTML='<div class="loading-state">Загружаем информацию о FLAMEXBOT…</div>';
  const [ownerResult,releasesResult]=await Promise.all([
    supabase.rpc('get_flamexbot_owner_public_card'),
    supabase.rpc('get_flamexbot_public_releases')
  ]);
  const owner=Array.isArray(ownerResult.data)?ownerResult.data[0]:null;
  const releases=Array.isArray(releasesResult.data)?releasesResult.data:[];
  const latest=releases[0]||null;
  const safeAvatar=owner?.avatar_url&&/^https:\/\//i.test(owner.avatar_url)?esc(owner.avatar_url):'';
  const ownerName=owner?.display_name||'Разработчик FLAMEXBOT';
  const ownerLink=owner?.username?'https://t.me/'+encodeURIComponent(String(owner.username).replace(/^@/,'')):'';
  const renderItems=value=>Array.isArray(value)&&value.length?'<ul>'+value.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>':'';
  const releaseCards=releases.map((release,index)=>'<details class="about-release" '+(index===0?'open':'')+'><summary><span class="about-release-version">'+esc(release.version)+'</span><span class="about-release-title"><b>'+esc(release.title)+'</b><small>'+esc(release.summary)+'</small></span><time>'+formatMskDateTime(release.published_at,{day:'2-digit',month:'long',year:'numeric'})+'</time></summary><div class="about-release-details">'+
    (renderItems(release.new_features)?'<section><b>✨ Новые возможности</b>'+renderItems(release.new_features)+'</section>':'')+
    (renderItems(release.fixes)?'<section><b>🛠 Исправления</b>'+renderItems(release.fixes)+'</section>':'')+
    (renderItems(release.improvements)?'<section><b>🚀 Улучшения</b>'+renderItems(release.improvements)+'</section>':'')+
    (renderItems(release.security_changes)?'<section><b>🔐 Безопасность</b>'+renderItems(release.security_changes)+'</section>':'')+
    (renderItems(release.design_changes)?'<section><b>🎨 Дизайн</b>'+renderItems(release.design_changes)+'</section>':'')+
    '<p>'+esc(release.release_notes||'')+'</p>'+(release.telegram_url?'<a href="'+esc(release.telegram_url)+'" target="_blank" rel="noopener noreferrer">Публикация в Telegram ↗</a>':'')+'</div></details>').join('');
  const admin=isFounderProfile(state.profile);
  const adminResult=admin?await supabase.rpc('admin_list_flamexbot_releases'):{data:[]};
  const adminReleases=Array.isArray(adminResult.data)?adminResult.data:[];
  host.innerHTML='<div class="page-heading about-page-heading">'+featureIllustration('about','О FLAMEXBOT','feature-illustration')+'<div><div class="eyebrow">ABOUT THE PROJECT</div><h1>О FLAMEXBOT</h1><p class="muted">Информация о проекте, разработчике и выпущенных обновлениях.</p></div></div>'+
    '<section class="business-card about-project-card"><div class="about-project-mark">✦</div><div><div class="eyebrow">PROJECT OVERVIEW</div><h2>FLAMEXBOT</h2><p>Инструменты для общения, персонализации Telegram и управления Telegram Business — в одном приложении.</p></div><div class="about-facts"><div><small>Текущая версия</small><b>'+(latest?esc(latest.version):'Пока не опубликована')+'</b></div><div><small>Последнее обновление</small><b>'+(latest?formatMskDateTime(latest.published_at,{day:'2-digit',month:'long',year:'numeric'}):'Нет опубликованных релизов')+'</b></div></div></section>'+
    '<section class="business-card about-owner-card"><div class="section-heading"><div><div class="eyebrow">PROJECT DEVELOPER</div><h3>Разработчик</h3></div></div>'+(owner?'<div class="about-owner-profile">'+(safeAvatar?'<img src="'+safeAvatar+'" alt="" class="about-owner-avatar">':'<div class="about-owner-avatar-fallback">✦</div>')+'<div><b>'+esc(ownerName)+'</b><small>'+(owner.username?'@'+esc(owner.username):'Разработчик FLAMEXBOT')+'</small><span>Разработчик</span></div>'+(ownerLink?'<a class="outline" href="'+esc(ownerLink)+'" target="_blank" rel="noopener noreferrer">Открыть профиль ↗</a>':'')+'</div>':'<div class="empty-state">Информация о разработчике пока недоступна.</div>')+'</section>'+
    '<section class="business-card about-channel-card"><div class="section-heading"><div><div class="eyebrow">OFFICIAL TELEGRAM</div><h3>Канал FLAMEXBOT</h3></div><span class="about-channel-mark">✈</span></div><p>Официальные новости, объявления и публикации об обновлениях проекта.</p><div class="about-channel-actions"><a class="primary" href="https://t.me/flamexbot1" target="_blank" rel="noopener noreferrer">Открыть канал</a><a class="outline" href="https://t.me/flamexbot1" target="_blank" rel="noopener noreferrer">Подписаться</a></div></section>'+
    '<section class="business-card about-releases-card"><div class="section-heading"><div><div class="eyebrow">RELEASE HISTORY</div><h3>История обновлений</h3></div><span class="payment-history-count">'+releases.length+'</span></div>'+(releases.length?'<div class="about-release-list">'+releaseCards+'</div>':'<div class="empty-state">Опубликованных обновлений пока нет.</div>')+(releasesResult.error?'<p class="business-warning">Не удалось загрузить историю обновлений.</p>':'')+'</section>'+
    '<section class="business-card about-info-card"><div class="section-heading"><div><div class="eyebrow">MORE INFORMATION</div><h3>О проекте</h3></div></div><div class="about-info-grid"><article><b>Возможности</b><p>Telegram Business, управление группами, личный помощник, стикеры, музыка, Steam и инструменты сообщества.</p></article><article><b>История проекта</b><p>Подтверждённая дата создания пока не опубликована.</p></article><article><b>Планы развития</b><p>Новые возможности будут объявляться по мере подготовки и выпуска.</p></article><article><b>Поддержка</b><p>Вопросы можно отправить через раздел «Техподдержка» в приложении.</p></article><article><b>Правила использования</b><p>Используй приложение законно и уважай правила Telegram и права других пользователей.</p></article><article><b>Конфиденциальность</b><p>Доступ к функциям и данным ограничивается настройками аккаунта и правами пользователя.</p></article></div></section>'+
    (admin?'<section class="business-card about-admin-card"><div class="section-heading"><div><div class="eyebrow">OWNER RELEASE CONTROL</div><h3>Управление релизами</h3></div><span class="business-status">Владелец</span></div><form id="about-release-form" class="about-release-form"><label>Версия<input name="version" placeholder="1.2.0" required maxlength="40"></label><label>Название<input name="title" placeholder="Название обновления" required maxlength="120"></label><label>Краткое описание<textarea name="summary" rows="2" maxlength="1000" required></textarea></label><label>Новые возможности<textarea name="new_features" rows="3" placeholder="Одна функция на строку"></textarea></label><label>Исправления<textarea name="fixes" rows="3" placeholder="Одно исправление на строку"></textarea></label><label>Улучшения<textarea name="improvements" rows="3" placeholder="Одно улучшение на строку"></textarea></label><label>Безопасность<textarea name="security_changes" rows="2"></textarea></label><label>Дизайн<textarea name="design_changes" rows="2"></textarea></label><label>Дополнительные заметки<textarea name="release_notes" rows="3" required></textarea></label><button class="primary" type="submit">Сохранить черновик релиза</button></form><div class="about-admin-release-list">'+adminReleases.map(release=>'<article class="about-admin-release"><div><b>'+esc(release.version)+' · '+esc(release.title)+'</b><small>'+esc(({draft:'Черновик',publishing:'Публикуется',published:'Опубликован',failed:'Ошибка публикации'})[release.publication_status]||release.publication_status)+'</small><details><summary>Предпросмотр публикации</summary><pre>'+esc('🔥 FLAMEXBOT — ОБНОВЛЕНИЕ '+release.version+'\\n\\n'+release.title+'\\n'+release.summary+'\\n\\n'+release.release_notes)+'</pre></details></div>'+(release.publication_status==='published'&&release.telegram_url?'<a href="'+esc(release.telegram_url)+'" target="_blank" rel="noopener noreferrer">Открыть ↗</a>':(['draft','failed'].includes(release.publication_status)?'<button class="outline" type="button" data-release-publish="'+release.id+'">Опубликовать</button>':''))+'</article>').join('')+'</div>'+(adminResult.error?'<p class="business-warning">Не удалось загрузить черновики релизов.</p>':'')+'</section>':'');
  host.querySelector('#about-release-form')?.addEventListener('submit',async event=>{
    event.preventDefault();const form=event.currentTarget;const data=new FormData(form);const button=form.querySelector('button[type="submit"]');button.disabled=true;
    const items=name=>String(data.get(name)||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean).slice(0,20);
    try{
      const {data:releaseId,error}=await supabase.rpc('admin_create_flamexbot_release',{p_version:String(data.get('version')||'').trim(),p_title:String(data.get('title')||'').trim(),p_summary:String(data.get('summary')||'').trim(),p_new_features:items('new_features'),p_fixes:items('fixes'),p_improvements:items('improvements'),p_security_changes:items('security_changes'),p_design_changes:items('design_changes'),p_release_notes:String(data.get('release_notes')||'').trim(),p_auto_publish:true});
      if(error)throw error;
      const {data:publication,error:publicationError}=await supabase.functions.invoke('flamexbot-release-publish',{body:{release_id:releaseId}});
      if(publicationError||publication?.error){
        toast('Обновление сохранено. Не удалось опубликовать его в Telegram — можно повторить публикацию ниже.');
      }else{
        toast('Обновление опубликовано в Telegram-канале.');
      }
      await renderAbout(host);
    }catch(error){toast(error?.message||'Не удалось сохранить релиз.');}finally{button.disabled=false;}
  });
  host.querySelectorAll('[data-release-publish]').forEach(button=>button.addEventListener('click',async()=>{
    if(!confirm('Опубликовать этот релиз в @flamexbot1?'))return;button.disabled=true;
    try{const {data,error}=await supabase.functions.invoke('flamexbot-release-publish',{body:{release_id:button.dataset.releasePublish}});if(error||data?.error)throw new Error(data?.message||'Не удалось опубликовать релиз.');toast('Релиз опубликован в Telegram.');await renderAbout(host);}
    catch(error){toast(error?.message||'Не удалось опубликовать релиз.');button.disabled=false;}
  }));
}

async function renderMusic(host) {
  host.innerHTML=`<div class="page-heading"><div class="about-heading-art">${featureIllustration('music','Музыка','feature-illustration')}</div><div><div class="eyebrow">FLAMEXBOT · MUSIC DISCOVERY</div><h1>Музыка</h1></div><p class="muted">Ищи треки по названию, исполнителю или строке из текста. Основной поиск использует Apple Music, резервный — Deezer и бесплатные текстовые каталоги.</p></div>
    <section class="business-card music-search-card">
      <form id="music-search-form" class="music-search-form">
        <label>Что ищем<input name="query" type="search" minlength="2" maxlength="120" placeholder="Название песни, исполнитель или строка из текста" autocomplete="off" required></label>
        <label>Тип поиска<select name="mode"><option value="title">Название и альбом</option><option value="artist">Исполнитель</option><option value="lyrics">Фрагмент текста песни</option></select></label>
        <button class="primary" type="submit">Найти музыку</button>
      </form>
      <div class="music-search-status" id="music-search-status" aria-live="polite">Введи запрос, чтобы найти музыку.</div>
      <div class="music-results" id="music-results"></div>
    </section>`;
  const form=host.querySelector('#music-search-form');
  const status=host.querySelector('#music-search-status');
  const results=host.querySelector('#music-results');
  form?.addEventListener('submit',async event=>{
    event.preventDefault();
    const query=String(new FormData(form).get('query')||'').trim();
    const mode=String(new FormData(form).get('mode')||'title');
    if(query.length<2){toast('Введи минимум два символа.');return;}
    const button=form.querySelector('button[type="submit"]');
    button.disabled=true;button.textContent='Ищем…';
    status.textContent='Ищем подходящие треки…';results.innerHTML='';
    try{
      const {data,error}=await supabase.functions.invoke('music-search',{body:{query,mode}});
      if(error||data?.error)throw new Error(data?.error||error?.message||'Музыкальный поиск недоступен');
      const tracks=Array.isArray(data?.results)?data.results:[];
      const safeUrl=value=>/^https:\/\//i.test(String(value||''))?esc(String(value)):'';
      const fallbackLinks=Array.isArray(data?.fallback_links)?data.fallback_links:[];
      status.textContent=data?.unavailable?String(data.message||'Бесплатные каталоги временно недоступны.'):(tracks.length?'Найдено: '+tracks.length+' · Источник: '+String(data.source||'музыкальный каталог')+(data.note?' · '+data.note:''):'Ничего не найдено. Попробуй другую строку или открой резервный поиск.');
      const fallbackHtml=fallbackLinks.map(link=>{
        const url=safeUrl(link?.url);
        return url?'<a class="music-free-fallback" href="'+url+'" target="_blank" rel="noopener noreferrer">'+esc(link.label||'Резервный поиск')+' ↗</a>':'';
      }).join('');
      if(!tracks.length){
        results.innerHTML=fallbackHtml;
        if(mode==='lyrics'&&!fallbackHtml){
          results.innerHTML='<a class="music-free-fallback" href="https://lyricfinder.net/?q='+encodeURIComponent(query)+'" target="_blank" rel="noopener noreferrer">LyricFinder ↗</a><a class="music-free-fallback" href="https://genius.com/search?q='+encodeURIComponent(query)+'" target="_blank" rel="noopener noreferrer">Genius ↗</a>';
        }
        return;
      }
      results.innerHTML=tracks.map(track=>{
        const artwork=safeUrl(track.artwork_url);
        const trackUrl=safeUrl(track.track_url);
        const previewUrl=safeUrl(track.preview_url);
        const duration=Number(track.duration_ms)>0?Math.floor(Number(track.duration_ms)/60000)+':'+String(Math.floor(Number(track.duration_ms)%60000/1000)).padStart(2,'0'):'';
        return `<article class="music-result">
          <div class="music-artwork">${artwork?'<img src="'+artwork+'" alt="" loading="lazy">':'<span>♫</span>'}</div>
          <div class="music-track-copy"><b>${esc(track.title||'Без названия')}</b><span>${esc(track.artist||'Неизвестный исполнитель')}</span><small>${esc(track.album||'')}${duration?' · '+duration:''}${track.source?' · '+esc(track.source):''}</small>${track.matched_lyrics?'<blockquote class="music-matched-lyrics">'+esc(track.matched_lyrics)+'</blockquote>':''}
            <div class="music-track-actions">${trackUrl?'<a href="'+trackUrl+'" target="_blank" rel="noopener noreferrer">Открыть трек ↗</a>':''}${previewUrl?'<audio controls preload="none" src="'+previewUrl+'" aria-label="Предпрослушивание '+esc(track.title||'трека')+'"></audio>':''}</div>
          </div>
        </article>`;
      }).join('')+fallbackHtml;
    }catch(error){
      status.textContent=error?.message||'Не удалось выполнить поиск.';
      toast('Ошибка музыкального поиска');
    }finally{
      button.disabled=false;button.textContent='Найти музыку';
    }
  });
}


async function renderSteam(host) {
  host.innerHTML='<div class="loading-state">Загружаем профиль Steam…</div>';
  const {data:account,error}=await supabase.from('flamexbot_steam_accounts')
    .select('steam_id,persona_name,avatar_url,profile_url,visibility_state,game_count,owned_games,total_playtime_minutes,game_achievements,steam_level,recent_games,sync_error,linked_at,last_synced_at')
    .eq('user_id',state.session.user.id).maybeSingle();
  const params=new URLSearchParams(window.location.search);
  const steamStatus=params.get('steam'),steamReason=params.get('steam_reason');
  if(steamStatus){
    params.delete('steam');params.delete('steam_reason');
    const cleanUrl=window.location.pathname+(params.toString()?'?'+params.toString():'')+window.location.hash;
    window.history.replaceState(window.history.state,'',cleanUrl);
    if(steamStatus==='linked'){
      const {data:syncData,error:syncError}=await supabase.functions.invoke('steam-sync',{body:{}});
      if(syncError||syncData?.error){
        toast('Steam подключён, но игровые данные пока не загрузились. Попробуй синхронизировать позже.');
      }else{
        toast(syncData.private_profile?'Steam подключён. Профиль закрыт настройками приватности.':syncData.library_unavailable?'Steam подключён. Библиотека скрыта настройками приватности.':'Steam успешно подключён и синхронизирован.');
      }
      await renderSteam(host);
      return;
    }
    toast(steamReason==='steam_auth_cancelled'?'Подключение Steam отменено.':'Не удалось подключить Steam. Попробуй ещё раз.');
  }
  if(error){
    host.innerHTML='<div class="page-heading"><h1>Steam</h1></div><section class="business-card"><p class="business-warning">Не удалось загрузить данные Steam.</p><button class="outline" id="steam-retry">Повторить</button></section>';
    host.querySelector('#steam-retry')?.addEventListener('click',()=>renderSteam(host));
    return;
  }
  const games=Array.isArray(account?.owned_games)?account.owned_games:[];
  const gameDetails=Array.isArray(account?.game_achievements)?account.game_achievements:[];
  const recentGames=Array.isArray(account?.recent_games)?account.recent_games:[];
  const totalPlaytime=Number(account?.total_playtime_minutes)||games.reduce((sum,game)=>sum+Math.max(0,Number(game.playtime_minutes)||0),0);
  const achievementsUnlocked=gameDetails.reduce((sum,item)=>sum+Math.max(0,Number(item.achievements_unlocked)||0),0);
  const avatarUrl=/^https:\/\//i.test(String(account?.avatar_url||''))?esc(account.avatar_url):'';
  const profileUrl=/^https:\/\//i.test(String(account?.profile_url||''))?esc(account.profile_url):'';
  const visibility=account?.visibility_state==='public'?'Открытый профиль':account?.visibility_state==='private'?'Закрытый профиль':'Статус приватности неизвестен';
  const privateProfile=account?.visibility_state==='private';
  const libraryUnavailable=account?.sync_error==='library_unavailable';
  const achievementHtml=gameDetails.map(item=>{
    const achievements=Array.isArray(item.achievements)?item.achievements:[];
    return '<article class="steam-achievement-card"><div><b>'+esc(item.game_name||'Игра')+'</b><small>'+Number(item.achievements_unlocked||0)+' из '+Number(item.achievements_available||0)+' достижений · '+(item.achievement_percent==null?'нет данных':Number(item.achievement_percent).toLocaleString('ru-RU')+'%')+'</small></div>'+(achievements.length?'<ul>'+achievements.slice(0,5).map(a=>'<li><b>'+esc(a.name||'Достижение')+'</b>'+(a.description?'<small>'+esc(a.description)+'</small>':'')+'</li>').join('')+'</ul>':'<small class="muted">Список достижений для этой игры недоступен.</small>')+'</article>';
  }).join('');
  host.innerHTML=`<div class="page-heading steam-page-heading">${featureIllustration('steam','Steam','feature-illustration')}<div><h1>Steam</h1><p class="muted">Подключение через официальный Steam OpenID. FLAMEXBOT не получает и не хранит пароль или Steam Guard.</p></div></div>
    <section class="business-card steam-account-card">
      ${account?`<div class="steam-profile-head">${avatarUrl?'<img src="'+avatarUrl+'" alt="" class="steam-avatar">':'<div class="steam-avatar-fallback">◉</div>'}<div class="steam-profile-copy"><b>${esc(account.persona_name||'Steam пользователь')}</b><small>${visibility}</small>${profileUrl?'<a href="'+profileUrl+'" target="_blank" rel="noopener noreferrer">Открыть профиль Steam ↗</a>':''}</div><span class="business-status is-connected">ПОДКЛЮЧЁН</span></div>
        <div class="steam-stats"><div><b>${privateProfile||libraryUnavailable?'—':Number(account.game_count||games.length).toLocaleString('ru-RU')}</b><small>Игр в библиотеке</small></div><div><b>${privateProfile||libraryUnavailable?'—':(totalPlaytime/60).toLocaleString('ru-RU',{maximumFractionDigits:1})+' ч'}</b><small>Общее время</small></div><div><b>${privateProfile||libraryUnavailable?'—':achievementsUnlocked.toLocaleString('ru-RU')}</b><small>Открыто достижений</small></div><div><b>${privateProfile||account.steam_level==null?'—':Number(account.steam_level).toLocaleString('ru-RU')}</b><small>Уровень Steam</small></div></div>
        ${privateProfile?'<div class="empty-state">Профиль Steam закрыт. Открой настройки приватности профиля и библиотеки, затем повтори синхронизацию.</div>':libraryUnavailable?'<div class="empty-state">Steam не предоставил список игр. Проверь отдельную настройку приватности библиотеки — она может быть закрыта даже при открытом профиле.</div>':games.length?'<div class="section-heading"><div><div class="eyebrow">STEAM LIBRARY</div><h3>Игры с наибольшим временем</h3></div><span class="payment-history-count">'+games.length+'</span></div><div class="steam-game-list">'+games.slice(0,30).map(game=>'<div class="steam-game-row"><div><b>'+esc(game.name||'Игра')+'</b></div><strong>'+(Math.max(0,Number(game.playtime_minutes)||0)/60).toLocaleString('ru-RU',{maximumFractionDigits:1})+' ч</strong></div>').join('')+'</div>':'<div class="empty-state">Библиотека ещё не синхронизирована. Нажми «Синхронизировать», чтобы загрузить игры.</div>'}
        ${!privateProfile&&recentGames.length?'<div class="section-heading"><div><div class="eyebrow">RECENTLY PLAYED</div><h3>Недавно запущенные игры</h3></div></div><div class="steam-game-list">'+recentGames.slice(0,10).map(game=>'<div class="steam-game-row"><div><b>'+esc(game.name||'Игра')+'</b><small>'+Math.round(Math.max(0,Number(game.playtime_2weeks_minutes)||0)/60*10)/10+' ч за последние две недели</small></div><strong>'+(Math.round(Math.max(0,Number(game.playtime_forever_minutes)||0)/60*10)/10).toLocaleString('ru-RU')+' ч всего</strong></div>').join('')+'</div>':''}
        ${!privateProfile&&gameDetails.length?'<div class="section-heading"><div><div class="eyebrow">ACHIEVEMENTS & STATS</div><h3>Достижения и статистика</h3><small class="muted">Проверяются для пяти игр с наибольшим временем. Доступность зависит от игры и настроек Steam.</small></div></div><div class="steam-achievement-list">'+achievementHtml+'</div>':''}
        ${account.sync_error==='partial_game_details'?'<p class="muted">Часть игровых достижений или статистики недоступна у соответствующих игр.</p>':''}
        <small class="muted">Последняя синхронизация: ${account.last_synced_at?formatMskDateTime(account.last_synced_at):'ещё не выполнялась'}.</small>`: '<div class="steam-unlinked"><div class="steam-logo-mark">◉</div><h3>Подключи Steam</h3><p class="muted">Steam будет привязан отдельно к твоему аккаунту FLAMEXBOT. Пароль и Steam Guard вводятся только на официальном сайте Steam.</p><span class="business-status">НЕ ПОДКЛЮЧЁН</span></div>'}
      <div class="steam-connect-actions">
        <button class="primary" id="steam-connect">${account?'Переподключить Steam':'Подключить Steam'}</button>
        ${account?'<button class="outline" id="steam-sync">Синхронизировать</button><button class="outline" id="steam-unlink">Отвязать Steam</button>':''}
      </div>
      
    </section>`;
  enhanceCollapsibleSections(host, [
    {selector:'.steam-game-list',key:'steam-games-'+(account?.steam_id||'none'),title:'Игры библиотеки'},
    {selector:'.steam-achievement-list',key:'steam-achievements',title:'Достижения и статистика'}
  ]);
  const recentHeading=[...host.querySelectorAll('.section-heading h3')].find(el=>el.textContent.includes('Недавно запущенные игры'));
  if(recentHeading){const recentList=recentHeading.closest('.section-heading')?.nextElementSibling;if(recentList?.classList.contains('steam-game-list')){const details=document.createElement('details');details.className='fx-collapsible';details.dataset.fxKey='steam-recent';details.open=localStorage.getItem('flamexbot:collapse:steam-recent')==='open';const summary=document.createElement('summary');summary.textContent='Недавно запущенные игры';const content=document.createElement('div');content.className='fx-collapsible-content';recentHeading.closest('.section-heading').before(details);details.append(summary,content);content.append(recentHeading.closest('.section-heading'),recentList);details.addEventListener('toggle',()=>localStorage.setItem('flamexbot:collapse:steam-recent',details.open?'open':'closed'));}}
  host.querySelector('#steam-connect')?.addEventListener('click',async event=>{
    const button=event.currentTarget;button.disabled=true;button.textContent='Подготавливаем Steam…';
    try{
      const {data,error}=await supabase.functions.invoke('steam-openid-start',{body:{}});
      if(error||data?.error||!data?.redirect_url)throw new Error('Не удалось начать подключение. Проверь интернет и попробуй ещё раз.');
      window.location.assign(data.redirect_url);
    }catch(error){toast(error?.message?.includes('Не удалось начать')?error.message:'Не удалось связаться со Steam. Попробуй ещё раз.');button.disabled=false;button.textContent=account?'Переподключить Steam':'Подключить Steam';}
  });
  host.querySelector('#steam-sync')?.addEventListener('click',async event=>{
    const button=event.currentTarget;button.disabled=true;button.textContent='Синхронизируем…';
    try{
      const {data,error}=await supabase.functions.invoke('steam-sync',{body:{}});
      if(error||data?.error)throw new Error(data?.message||'Не удалось обновить профиль Steam. Попробуй ещё раз.');
      toast(data.private_profile?'Профиль Steam закрыт — библиотека недоступна.':data.library_unavailable?'Библиотека Steam скрыта настройками приватности.':data.partial?'Данные обновлены частично.':'Steam синхронизирован.');
      await renderSteam(host);
    }catch(error){toast(error?.message||'Не удалось синхронизировать Steam.');button.disabled=false;button.textContent='Синхронизировать';}
  });
  host.querySelector('#steam-unlink')?.addEventListener('click',async event=>{
    if(!confirm('Отвязать Steam от FLAMEXBOT? Сохранённые данные Steam будут удалены из профиля.'))return;
    const button=event.currentTarget;button.disabled=true;button.textContent='Отвязываем…';
    try{
      const {data,error}=await supabase.functions.invoke('steam-unlink',{body:{}});
      if(error||data?.error)throw new Error('Не удалось отвязать Steam. Попробуй ещё раз.');
      toast('Steam отвязан.');await renderSteam(host);
    }catch(error){toast(error?.message||'Не удалось отвязать Steam.');button.disabled=false;button.textContent='Отвязать Steam';}
  });
}


function seasonLocalDateTime(value) {
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0,16);
}

async function renderSeasonLeaderboard(host) {
  host.innerHTML = '<div class="loading-state">Загружаем рейтинг сезона…</div>';
  const [seasonResult, boardResult] = await Promise.all([
    supabase.from('flamexbot_seasons').select('title,ends_at').eq('is_active',true).lte('starts_at',new Date().toISOString()).gt('ends_at',new Date().toISOString()).order('starts_at',{ascending:false}).limit(1).maybeSingle(),
    supabase.rpc('get_flamexbot_season_leaderboard',{p_limit:100})
  ]);
  if (seasonResult.error || boardResult.error) {
    const error = seasonResult.error || boardResult.error;
    host.innerHTML = `<div class="page-heading"><h1>🏆 Рейтинг сезона</h1></div><div class="business-warning">${esc(error.message)}</div><button class="outline" id="season-board-retry">Повторить</button>`;
    host.querySelector('#season-board-retry')?.addEventListener('click',()=>renderSeasonLeaderboard(host));
    return;
  }
  const rows = boardResult.data || [];
  const medals = ['🥇','🥈','🥉'];
  host.innerHTML = `
    <div class="page-heading"><div class="eyebrow">FLAMEXBOT · SEASON RANKING</div><h1>🏆 Рейтинг сезона</h1><p class="muted">${esc(seasonResult.data?.title||'Текущий сезон')} · Топ участников по сезонному опыту</p></div>
    <section class="business-card leaderboard-summary"><b>${rows.length}</b><span>участников в рейтинге</span><button class="outline small" data-go="season">К пропуску →</button></section>
    <section class="business-card leaderboard-list leaderboard-v2">
      ${rows.map(row=>`<article class="leaderboard-row community-leaderboard-row ${Number(row.rank_position)<=3?'top-three':''}">
        <span class="leaderboard-rank">${medals[Number(row.rank_position)-1]||'#'+row.rank_position}</span>
        <span class="leaderboard-avatar">${row.avatar_url?`<img src="${esc(row.avatar_url)}" alt="">`:'🔥'}</span>
        <span class="leaderboard-person"><b>${esc(row.display_name||row.username||'Участник')}</b><small>${row.username?'@'+esc(row.username):'Участник FLAMEXBOT'} · Уровень ${Number(row.level)||1}</small></span>
        <strong>${Number(row.xp||0).toLocaleString('ru-RU')} <small>XP</small></strong>
      </article>`).join('') || '<div class="empty-state">Пока нет участников с сезонным опытом. Выполни первое задание и стань первым!</div>'}
    </section>`;
}

async function renderSeasonAdmin(host) {
  if (!isFounderProfile()) {
    host.innerHTML='<div class="page-heading"><h1>Нет доступа</h1><p class="muted">Редактор сезона доступен только основателю.</p></div>';
    return;
  }
  host.innerHTML='<div class="loading-state">Загружаем редактор сезона…</div>';
  const {data:season,error:seasonError}=await supabase.from('flamexbot_seasons').select('id,title,starts_at,ends_at,pro_cost,is_active').eq('is_active',true).order('starts_at',{ascending:false}).limit(1).maybeSingle();
  if(seasonError||!season){host.innerHTML=`<div class="page-heading"><h1>Редактор сезона</h1></div><div class="business-warning">${esc(seasonError?.message||'Активный сезон не найден')}</div>`;return;}
  const {data:levels,error}=await supabase.from('flamexbot_season_pass_levels').select('pass_tier,level,reward_type,reward_amount,reward_payload').eq('season_id',season.id).order('level');
  if(error){host.innerHTML=`<div class="business-warning">${esc(error.message)}</div>`;return;}
  const rewardOptions=[['coins','Монеты'],['premium_days','Дни Premium'],['wheel_spins','Прокрутки'],['addon','Дополнение'],['none','Без награды']];
  host.innerHTML=`
    <div class="page-heading"><div class="eyebrow">FOUNDER ONLY · SEASON CONTROL</div><h1>🎟️ Редактор сезона</h1><p class="muted">Изменения применяются сразу после сохранения. Сервер отдельно проверяет права основателя.</p></div>
    <form id="season-admin-form" class="season-editor-form">
      <section class="business-card season-editor-settings">
        <label>Название сезона<input name="title" maxlength="100" minlength="3" required value="${esc(season.title)}"></label>
        <div class="season-editor-two">
          <label>Начало сезона<input name="starts_at" type="datetime-local" required value="${seasonLocalDateTime(season.starts_at)}"></label>
          <label>Окончание сезона<input name="ends_at" type="datetime-local" required value="${seasonLocalDateTime(season.ends_at)}"></label>
        </div>
        <label>Стоимость Pro Pass в монетах<input name="pro_cost" type="number" min="1" max="100000" required value="${Number(season.pro_cost||500)}"></label>
        <div class="season-editor-note">Сейчас в сезоне ${levels.length} наград. Редактирование наград не сбрасывает уже полученные пользователями призы.</div>
      </section>
      <div class="section-heading"><div><div class="eyebrow">REWARD CONFIGURATION</div><h3>Награды по уровням</h3></div><span class="admin-secure">60 ячеек</span></div>
      <div class="season-editor-tier"><h3>Free Pass</h3><div class="season-editor-grid">${levels.filter(x=>x.pass_tier==='free').map(row=>seasonRewardEditorRow(row,rewardOptions)).join('')}</div></div>
      <div class="season-editor-tier"><h3>💎 Pro Pass</h3><div class="season-editor-grid">${levels.filter(x=>x.pass_tier==='pro').map(row=>seasonRewardEditorRow(row,rewardOptions)).join('')}</div></div>
      <div class="season-editor-actions"><button class="primary" type="submit" id="season-admin-save">Сохранить изменения</button><button class="outline" type="button" data-go="admin">Назад в админку</button></div>
      <div id="season-admin-status" class="season-editor-status" aria-live="polite"></div>
    </form>`;
  host.querySelector('#season-admin-form')?.addEventListener('submit',async event=>{
    event.preventDefault();
    const form=event.currentTarget,button=host.querySelector('#season-admin-save'),status=host.querySelector('#season-admin-status');
    const fd=new FormData(form);
    const rewards=[...form.querySelectorAll('[data-season-reward]')].map(row=>({
      pass_tier:row.dataset.tier,level:Number(row.dataset.level),
      reward_type:row.querySelector('[data-reward-type]').value,
      reward_amount:Number(row.querySelector('[data-reward-amount]').value),
      reward_payload:row.dataset.payload?JSON.parse(row.dataset.payload):{}
    }));
    const starts=new Date(fd.get('starts_at')),ends=new Date(fd.get('ends_at'));
    if(!(ends>starts)){toast('Дата окончания должна быть позже даты начала.');return;}
    button.disabled=true;button.textContent='Сохраняем…';status.textContent='';
    try{
      const {data,error}=await supabase.rpc('update_flamexbot_season',{
        p_season_id:season.id,p_title:String(fd.get('title')).trim(),
        p_starts_at:starts.toISOString(),p_ends_at:ends.toISOString(),
        p_pro_cost:Number(fd.get('pro_cost')),p_rewards:rewards
      });
      if(error)throw error;
      status.textContent='✓ Сохранено. Обновлено наград: '+Number(data?.updated_rewards||0)+'.';
      toast('Настройки сезона сохранены');
    }catch(err){status.textContent='Не удалось сохранить: '+(err?.message||'ошибка');toast('Ошибка сохранения сезона');}
    finally{button.disabled=false;button.textContent='Сохранить изменения';}
  });
}

function seasonRewardEditorRow(row,options) {
  return `<div class="season-editor-reward" data-season-reward data-tier="${esc(row.pass_tier)}" data-level="${Number(row.level)}" data-payload='${esc(JSON.stringify(row.reward_payload||{}))}'>
    <b>Уровень ${Number(row.level)}</b>
    <select data-reward-type aria-label="Тип награды уровня ${Number(row.level)}">${options.map(([value,label])=>`<option value="${value}" ${row.reward_type===value?'selected':''}>${label}</option>`).join('')}</select>
    <input data-reward-amount type="number" min="0" max="100000" value="${Number(row.reward_amount)||0}" aria-label="Количество награды">
  </div>`;
}


async function renderSeasonEvents(host,showHistory=false) {
  host.innerHTML='<div class="loading-state">Загружаем сезонные события…</div>';
  const {data:events,error}=await supabase.rpc(showHistory?'get_flamexbot_season_event_history':'get_flamexbot_season_events');
  if(error){host.innerHTML='<div class="page-heading"><h1>🎯 Сезонные события</h1></div><div class="business-warning">'+esc(error.message)+'</div><button class="outline" id="events-retry">Повторить</button>';host.querySelector('#events-retry')?.addEventListener('click',()=>renderSeasonEvents(host));return;}
  const now=Date.now();
  host.innerHTML=`<div class="page-heading"><div class="eyebrow">FLAMEXBOT · LIMITED CHALLENGES</div><h1>🎯 Сезонные события</h1><p class="muted">Выполняй временные испытания, собирай ежедневные награды и получай дополнительный сезонный XP.</p><div class="season-event-switch"><button class="outline small" data-event-view="active">Активные</button><button class="outline small" data-event-view="history">Архив</button></div></div>
    <div class="season-event-list">${(events||[]).map(e=>{
      const progress=Number(e.progress_count)||0,target=Math.max(1,Number(e.goal_count)||1),percent=Math.min(100,Math.round(progress/target*100));
      const claimed=e.claimed===true,done=progress>=target,starts=new Date(e.starts_at).getTime()>now;
      return `<article class="business-card season-event-card ${claimed?'claimed':done?'ready':''}">
        <div class="season-event-top"><span class="season-event-icon">${esc(e.icon||'🔥')}</span><span class="season-event-time">${starts?'Начнётся '+formatMskDateTime(e.starts_at):'До '+formatMskDateTime(e.ends_at)}</span></div>
        <h3>${esc(e.title)}</h3><p>${esc(e.description||'')}</p>
        <div class="season-event-progress"><div><b>Выполнено заданий</b><strong>${Math.min(progress,target)} / ${target}</strong></div><span class="task-progress-track"><i style="width:${percent}%"></i></span></div>
        <div class="season-event-bottom"><span>🏆 +${Number(e.reward_xp)} XP</span><div class="season-event-actions"><button class="outline small" data-event-winners="${esc(e.event_id)}">🏆 Победители</button><button class="${done&&!claimed?'primary':'outline'} small" data-claim-event="${esc(e.event_id)}" ${showHistory||!done||claimed||starts?'disabled':''}>${claimed?'Получено':showHistory?'Событие завершено':done?'Забрать награду':starts?'Скоро':'Выполняй'}</button></div></div>
        <div class="season-event-winners" data-event-winners-panel="${esc(e.event_id)}" hidden></div>
      </article>`;
    }).join('')||(showHistory?'<div class="empty-state">Архив пока пуст. Завершённые события появятся здесь.</div>':'<div class="empty-state">Активных событий пока нет. Загляни позже — новые испытания появятся здесь.</div>')}</div>
    <section class="daily-task-footer"><span>⚡</span><div><b>Как считается прогресс</b><small>Учитываются только реально полученные награды за ежедневные задания в период события. Одну награду события можно забрать один раз.</small></div></section>`;
  host.querySelectorAll('[data-event-winners]').forEach(btn=>btn.addEventListener('click',async()=>{
    const panel=host.querySelector('[data-event-winners-panel="'+btn.dataset.eventWinners+'"]');
    if(!panel)return;
    if(!panel.hidden){panel.hidden=true;btn.textContent='🏆 Победители';return;}
    panel.hidden=false;panel.innerHTML='<div class="loading-state">Загружаем победителей…</div>';btn.disabled=true;
    const {data,error}=await supabase.rpc('get_flamexbot_season_event_leaderboard',{p_event_id:btn.dataset.eventWinners,p_limit:50});
    btn.disabled=false;btn.textContent='Скрыть победителей';
    if(error){panel.innerHTML='<div class="business-warning">'+esc(error.message)+'</div>';return;}
    const medals=['🥇','🥈','🥉'];
    panel.innerHTML=(data||[]).map(row=>'<div class="season-event-winner"><span class="season-event-winner-rank">'+(medals[Number(row.rank_position)-1]||('#'+row.rank_position))+'</span><span class="season-event-winner-avatar">'+avatar(row.avatar_url||row.telegram_photo_url,row.display_name||row.username||'Участник','avatar-sm')+'</span><span class="season-event-winner-name"><b>'+esc(row.display_name||'Участник')+'</b><small>'+(row.username?'@'+esc(row.username):'Участник FLAMEXBOT')+' · '+formatMskDateTime(row.claimed_at)+'</small></span><strong>'+Number(row.progress_at_claim||0)+' / цель</strong><em>+'+Number(row.reward_xp||0)+' XP</em></div>').join('')||'<div class="empty-state">Пока никто не забрал награду. Стань первым!</div>';
  }));
  host.querySelectorAll('[data-event-view]').forEach(btn=>btn.addEventListener('click',()=>renderSeasonEvents(host,btn.dataset.eventView==='history')));
  host.querySelectorAll('[data-claim-event]').forEach(btn=>btn.addEventListener('click',async()=>{
    btn.disabled=true;btn.textContent='Проверяем…';
    const {data,error}=await supabase.rpc('claim_flamexbot_season_event',{p_event_id:btn.dataset.claimEvent});
    if(error){toast(error.message?.includes('already claimed')?'Награда уже получена':error.message?.includes('not completed')?'Испытание ещё не выполнено':'Не удалось забрать награду: '+error.message);await renderSeasonEvents(host,showHistory);return;}
    toast('Получено +'+Number(data?.reward_xp||0)+' сезонного XP');
    await renderSeasonEvents(host,showHistory);
  }));
}

async function renderSeasonEventsAdmin(host) {
  if(!isFounderProfile()){host.innerHTML='<div class="business-warning">Раздел доступен только основателю.</div>';return;}
  host.innerHTML='<div class="loading-state">Загружаем управление событиями…</div>';
  const {data:events,error}=await supabase.from('flamexbot_season_events').select('*').order('created_at',{ascending:false});
  if(error){host.innerHTML='<div class="business-warning">'+esc(error.message)+'</div>';return;}
  host.innerHTML=`<div class="page-heading"><div class="eyebrow">FOUNDER ONLY · EVENT CONTROL</div><h1>🎯 Управление событиями</h1><p class="muted">Создавай ограниченные по времени испытания. Прогресс подтверждается сервером по истории ежедневных заданий.</p></div>
    <form class="business-card season-event-form" id="season-event-form">
      <h3>＋ Создать событие</h3>
      <label>Название<input name="title" maxlength="100" minlength="3" required placeholder="Например: Неделя активности"></label>
      <label>Описание<textarea name="description" maxlength="500" rows="2" placeholder="Что нужно сделать участникам?"></textarea></label>
      <div class="season-event-form-grid">
        <label>Начало<input name="starts_at" type="datetime-local" required></label>
        <label>Окончание<input name="ends_at" type="datetime-local" required></label>
        <label>Цель: забрать ежедневных наград<input name="goal_count" type="number" min="1" max="1000" value="5" required></label>
        <label>Награда XP<input name="reward_xp" type="number" min="1" max="10000" value="100" required></label>
      </div>
      <label>Иконка<input name="icon" maxlength="8" value="🔥"></label>
      <button class="primary" type="submit" id="season-event-create">Создать событие</button>
      <p class="season-editor-status" id="season-event-status" aria-live="polite"></p>
    </form>
    <div class="section-heading"><div><div class="eyebrow">EVENT ARCHIVE</div><h3>Созданные события</h3></div><span class="admin-secure">${(events||[]).length} всего</span></div>
    <div class="season-event-admin-list">${(events||[]).map(e=>`<article class="business-card season-event-admin-row">
      <div><b>${esc(e.icon)} ${esc(e.title)}</b><small>${formatMskDateTime(e.starts_at)} — ${formatMskDateTime(e.ends_at)} · цель ${e.goal_count} · +${e.reward_xp} XP</small></div>
      <div class="season-event-admin-actions"><span class="business-status ${e.is_active?'is-connected':'is-disconnected'}">${e.is_active?'Включено':'Выключено'}</span><button class="outline small" data-toggle-event="${e.id}" data-active="${e.is_active}">${e.is_active?'Выключить':'Включить'}</button><button class="outline small danger" data-delete-event="${e.id}">Удалить</button></div>
    </article>`).join('')||'<div class="empty-state">Событий ещё нет. Создай первое выше.</div>'}</div>`;
  host.querySelector('#season-event-form')?.addEventListener('submit',async ev=>{
    ev.preventDefault();const form=ev.currentTarget,fd=new FormData(form),button=host.querySelector('#season-event-create'),status=host.querySelector('#season-event-status');
    const start=new Date(fd.get('starts_at')),end=new Date(fd.get('ends_at'));
    if(!(end>start)){status.textContent='Дата окончания должна быть позже начала.';return;}
    button.disabled=true;button.textContent='Создаём…';
    const {error}=await supabase.from('flamexbot_season_events').insert({title:String(fd.get('title')).trim(),description:String(fd.get('description')||'').trim(),starts_at:start.toISOString(),ends_at:end.toISOString(),goal_type:'daily_tasks',goal_count:Number(fd.get('goal_count')),reward_xp:Number(fd.get('reward_xp')),icon:String(fd.get('icon')||'🔥'),created_by:state.session.user.id});
    if(error){status.textContent='Ошибка: '+error.message;button.disabled=false;button.textContent='Создать событие';return;}
    toast('Событие создано');await renderSeasonEventsAdmin(host);
  });
  host.querySelectorAll('[data-toggle-event]').forEach(btn=>btn.addEventListener('click',async()=>{
    btn.disabled=true;const {error}=await supabase.from('flamexbot_season_events').update({is_active:btn.dataset.active!=='true',updated_at:new Date().toISOString()}).eq('id',btn.dataset.toggleEvent);
    if(error)toast('Не удалось изменить статус: '+error.message);else toast('Статус события обновлён');await renderSeasonEventsAdmin(host);
  }));
  host.querySelectorAll('[data-delete-event]').forEach(btn=>btn.addEventListener('click',async()=>{
    if(!confirm('Удалить событие и связанные отметки о наградах?'))return;
    btn.disabled=true;const {error}=await supabase.from('flamexbot_season_events').delete().eq('id',btn.dataset.deleteEvent);
    if(error){toast('Не удалось удалить: '+error.message);btn.disabled=false;}else{toast('Событие удалено');await renderSeasonEventsAdmin(host);}
  }));
}


async function renderSeasonPromos(host) {
  host.innerHTML='<div class="loading-state">Загружаем промокоды…</div>';
  const {data:history,error}=await supabase.rpc('get_flamexbot_season_promo_history');
  if(error){host.innerHTML='<div class="page-heading"><h1>🎟️ Промокоды сезона</h1></div><div class="business-warning">'+esc(error.message)+'</div>';return;}
  host.innerHTML=`<div class="page-heading"><div class="eyebrow">FLAMEXBOT · SEASON REWARDS</div><h1>🎟️ Промокоды сезона</h1><p class="muted">Введи промокод, чтобы получить дополнительный сезонный опыт. Каждый код можно активировать один раз на аккаунт.</p></div>
    <form class="business-card season-promo-redeem" id="season-promo-redeem"><label>Промокод<input name="code" maxlength="32" minlength="4" autocomplete="off" autocapitalize="characters" placeholder="ВВЕДИ-КОД" required></label><button class="primary" type="submit">Активировать код</button><p class="season-editor-status" id="season-promo-status" aria-live="polite"></p></form>
    <div class="section-heading"><div><div class="eyebrow">REDEEM HISTORY</div><h3>Мои активации</h3></div><span class="admin-secure">${(history||[]).length} получено</span></div>
    <div class="season-promo-history">${(history||[]).map(item=>`<article class="business-card season-promo-history-row"><div><b>${esc(item.title||item.code)}</b><small>${esc(item.code)} · ${formatMskDateTime(item.claimed_at)}</small></div><strong>+${Number(item.reward_xp)} XP</strong></article>`).join('')||'<div class="empty-state">Ты ещё не активировал промокоды. Следи за новостями сезона!</div>'}</div>`;
  const form=host.querySelector('#season-promo-redeem');
  const input=form.querySelector('[name="code"]');
  input.addEventListener('input',()=>{input.value=input.value.toUpperCase().replace(/\\s+/g,'');});
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const button=form.querySelector('button'),status=host.querySelector('#season-promo-status');
    const code=input.value.trim().toUpperCase();
    if(!/^[A-Z0-9_-]{4,32}$/.test(code)){status.textContent='Код должен содержать 4–32 латинских буквы, цифры, дефис или подчёркивание.';return;}
    button.disabled=true;button.textContent='Проверяем…';status.textContent='';
    const {data,error}=await supabase.rpc('redeem_flamexbot_season_promo',{p_code:code});
    if(error){
      const message=error.message||'Не удалось активировать код.';
      status.textContent=message.includes('already redeemed')?'Ты уже активировал этот промокод.':message.includes('not found')?'Промокод не найден или отключён.':message.includes('expired')?'Срок действия промокода закончился.':message.includes('limit reached')?'Лимит активаций этого промокода исчерпан.':message.includes('not active yet')?'Промокод ещё не начал действовать.':message.includes('no active season')?'Сейчас нет активного сезона.':'Ошибка: '+message;
      button.disabled=false;button.textContent='Активировать код';return;
    }
    toast('Промокод принят: +'+Number(data?.reward_xp||0)+' сезонного XP');
    await renderSeasonPromos(host);
  });
}

async function renderSeasonPromoAdmin(host) {
  if(!isFounderProfile()){host.innerHTML='<div class="business-warning">Раздел доступен только основателю.</div>';return;}
  host.innerHTML='<div class="loading-state">Загружаем промокоды…</div>';
  const {data:rows,error}=await supabase.rpc('admin_list_flamexbot_season_promos');
  if(error){host.innerHTML='<div class="business-warning">'+esc(error.message)+'</div>';return;}
  const dateValue=(d)=>{const x=new Date(d.getTime()-d.getTimezoneOffset()*60000);return x.toISOString().slice(0,16);};
  const start=new Date(Date.now()+60000),end=new Date(Date.now()+7*86400000);
  host.innerHTML=`<div class="page-heading"><div class="eyebrow">FOUNDER ONLY · SEASON REWARDS</div><h1>🎟️ Управление промокодами</h1><p class="muted">Создавай коды с наградой XP, сроком действия и общим лимитом активаций.</p></div>
    <form class="business-card season-promo-form" id="season-promo-create">
      <h3>＋ Создать промокод</h3>
      <label>Код<input name="code" maxlength="32" minlength="4" pattern="[A-Za-z0-9_-]{4,32}" placeholder="FLAMEX2026" required></label>
      <label>Название / описание<input name="title" maxlength="120" placeholder="Подарок к запуску сезона"></label>
      <div class="season-event-form-grid">
        <label>Награда XP<input name="reward_xp" type="number" min="1" max="100000" value="250" required></label>
        <label>Лимит активаций<input name="max_redemptions" type="number" min="1" max="1000000" placeholder="Без лимита"></label>
        <label>Начало<input name="starts_at" type="datetime-local" value="${dateValue(start)}" required></label>
        <label>Окончание<input name="ends_at" type="datetime-local" value="${dateValue(end)}" required></label>
      </div>
      <button class="primary" type="submit" id="season-promo-create-button">Создать промокод</button>
      <p class="season-editor-status" id="season-promo-admin-status" aria-live="polite"></p>
    </form>
    <div class="section-heading"><div><div class="eyebrow">PROMO CODE CONTROL</div><h3>Все промокоды</h3></div><span class="admin-secure">${(rows||[]).length} всего</span></div>
    <div class="season-promo-history">${(rows||[]).map(item=>`<article class="business-card season-promo-admin-row"><div><b>${esc(item.code)} · +${Number(item.reward_xp)} XP</b><small>${esc(item.title||'Без названия')} · ${Number(item.claim_count)||0}${item.max_redemptions==null?'':' / '+Number(item.max_redemptions)} активаций<br>${formatMskDateTime(item.starts_at)} — ${formatMskDateTime(item.ends_at)}</small></div><div class="season-promo-admin-actions"><span class="business-status ${item.is_active?'is-connected':'is-disconnected'}">${item.is_active?'Включён':'Выключен'}</span><button class="outline small" data-promo-toggle="${item.id}" data-active="${item.is_active}">${item.is_active?'Выключить':'Включить'}</button><button class="outline small danger" data-promo-delete="${item.id}">Удалить</button></div></article>`).join('')||'<div class="empty-state">Промокодов ещё нет. Создай первый выше.</div>'}</div>`;
  const form=host.querySelector('#season-promo-create');
  form.querySelector('[name="code"]').addEventListener('input',e=>{e.currentTarget.value=e.currentTarget.value.toUpperCase().replace(/\\s+/g,'');});
  form.addEventListener('submit',async event=>{
    event.preventDefault();const fd=new FormData(form),button=host.querySelector('#season-promo-create-button'),status=host.querySelector('#season-promo-admin-status');
    const startAt=new Date(fd.get('starts_at')),endAt=new Date(fd.get('ends_at')),limit=String(fd.get('max_redemptions')||'').trim();
    if(!(endAt>startAt)){status.textContent='Дата окончания должна быть позже начала.';return;}
    button.disabled=true;button.textContent='Создаём…';
    const {error:createError}=await supabase.rpc('admin_create_flamexbot_season_promo',{
      p_code:String(fd.get('code')||'').trim().toUpperCase(),p_title:String(fd.get('title')||'').trim(),
      p_reward_xp:Number(fd.get('reward_xp')),p_starts_at:startAt.toISOString(),p_ends_at:endAt.toISOString(),
      p_max_redemptions:limit?Number(limit):null
    });
    if(createError){status.textContent='Ошибка: '+createError.message;button.disabled=false;button.textContent='Создать промокод';return;}
    toast('Промокод создан');await renderSeasonPromoAdmin(host);
  });
  host.querySelectorAll('[data-promo-toggle]').forEach(btn=>btn.addEventListener('click',async()=>{
    btn.disabled=true;const {error:toggleError}=await supabase.rpc('admin_set_flamexbot_season_promo_active',{p_id:btn.dataset.promoToggle,p_active:btn.dataset.active!=='true'});
    if(toggleError)toast('Не удалось изменить статус: '+toggleError.message);else toast('Статус промокода обновлён');await renderSeasonPromoAdmin(host);
  }));
  host.querySelectorAll('[data-promo-delete]').forEach(btn=>btn.addEventListener('click',async()=>{
    if(!confirm('Удалить промокод и его историю активаций?'))return;
    btn.disabled=true;const {error:deleteError}=await supabase.rpc('admin_delete_flamexbot_season_promo',{p_id:btn.dataset.promoDelete});
    if(deleteError){toast('Не удалось удалить: '+deleteError.message);btn.disabled=false;}else{toast('Промокод удалён');await renderSeasonPromoAdmin(host);}
  }));
}

async function renderSeasonHub(host) {
  const tabs=[['pass','🎟️','Пропуск'],['rating','🏆','Рейтинг'],['events','🎯','События'],['promos','🎫','Промокоды']];
  host.innerHTML='<div class="page-heading"><div class="eyebrow">FLAMEXBOT · SEASON CENTER</div><h1>🎟️ Сезонный центр</h1><p class="muted">Все сезонные возможности собраны в одном месте.</p></div><nav class="season-hub-tabs" aria-label="Разделы сезона">'+tabs.map(([key,icon,label])=>'<button type="button" class="season-hub-tab" data-season-tab="'+key+'">'+icon+' '+label+'</button>').join('')+'</nav><div id="season-hub-content" class="season-hub-content"></div>';
  const panel=host.querySelector('#season-hub-content');
  const render=async key=>{
    host.querySelectorAll('[data-season-tab]').forEach(button=>button.classList.toggle('active',button.dataset.seasonTab===key));
    if(key==='rating')await renderSeasonLeaderboard(panel);
    else if(key==='events')await renderSeasonEvents(panel);
    else if(key==='promos')await renderSeasonPromos(panel);
    else await renderSeasonPass(panel);
  };
  host.querySelectorAll('[data-season-tab]').forEach(button=>button.addEventListener('click',()=>render(button.dataset.seasonTab)));
  await render('pass');
}

async function renderSeasonPass(host) {
  const uid = state.session.user.id;
  host.innerHTML = '<div class="loading-state">Загружаем сезонный пропуск…</div>';
  const now = new Date();
  const { data: season, error: seasonError } = await supabase.from('flamexbot_seasons')
    .select('id,season_key,title,starts_at,ends_at,pro_cost')
    .eq('is_active', true).lte('starts_at', now.toISOString()).gt('ends_at', now.toISOString())
    .order('starts_at', { ascending: false }).limit(1).maybeSingle();
  if (seasonError) {
    host.innerHTML = `<div class="page-heading"><h1>Сезонный пропуск 🎟️</h1></div><div class="business-warning">Не удалось загрузить сезон: ${esc(seasonError.message)}</div><button class="outline" id="season-retry">Повторить</button>`;
    host.querySelector('#season-retry')?.addEventListener('click', () => renderSeasonPass(host));
    return;
  }
  if (!season) {
    host.innerHTML = '<div class="page-heading"><h1>Сезонный пропуск 🎟️</h1><p class="muted">Новый сезон скоро начнётся.</p></div><div class="empty-state">Сейчас нет активного сезона. Загляни чуть позже — награды и задания появятся здесь.</div>';
    return;
  }
  const [progressResult, levelsResult, claimsResult, walletResult] = await Promise.all([
    supabase.from('flamexbot_season_pass_progress').select('xp,level,pass_tier').eq('user_id', uid).eq('season_id', season.id).maybeSingle(),
    supabase.from('flamexbot_season_pass_levels').select('pass_tier,level,reward_type,reward_amount,reward_payload').eq('season_id', season.id).order('level'),
    supabase.from('flamexbot_season_pass_claims').select('pass_tier,level').eq('user_id', uid).eq('season_id', season.id),
    supabase.from('flamexbot_wallets').select('balance').eq('user_id', uid).maybeSingle()
  ]);
  const failed = [progressResult, levelsResult, claimsResult, walletResult].find(result => result.error);
  if (failed) {
    host.innerHTML = `<div class="page-heading"><h1>${esc(season.title)} 🎟️</h1></div><div class="business-warning">Не удалось загрузить данные пропуска: ${esc(failed.error.message)}</div><button class="outline" id="season-retry">Повторить</button>`;
    host.querySelector('#season-retry')?.addEventListener('click', () => renderSeasonPass(host));
    return;
  }
  const hasProgress = Boolean(progressResult.data);
  let progress = progressResult.data || { xp: 0, level: 1, pass_tier: 'free' };
  let tier = progress.pass_tier || 'free';
  let balance = Number(walletResult.data?.balance || 0);
  const claimed = new Set((claimsResult.data || []).map(row => row.pass_tier + ':' + row.level));
  const levels = levelsResult.data || [];
  const totalXp = Math.max(0, Number(progress.xp || 0));
  const currentLevel = Math.max(1, Math.min(30, Number(progress.level || Math.floor(totalXp / 100) + 1)));
  const xpInLevel = currentLevel >= 30 ? 100 : totalXp % 100;
  const daysLeft = Math.max(0, Math.ceil((new Date(season.ends_at).getTime() - Date.now()) / 86400000));
  const proCostLabel = Number(season.pro_cost||500).toLocaleString('ru-RU');
  const celebrateSeasonReward = () => {
    const card = host.querySelector('.season-progress-card');
    if (!card) return;
    card.classList.remove('season-reward-pop');
    void card.offsetWidth;
    card.classList.add('season-reward-pop');
  };
  const labelReward = reward => reward.reward_type === 'coins' ? Number(reward.reward_amount) + ' монет'
    : reward.reward_type === 'premium_days' ? Number(reward.reward_amount) + ' дн. Premium'
    : reward.reward_type === 'wheel_spins' ? Number(reward.reward_amount) + ' прокруток'
    : reward.reward_type === 'addon' ? (reward.reward_payload?.addon_code === 'command_protection_5d' ? 'Защита от команд · 5 дней' : 'Дополнение: ' + (reward.reward_payload?.addon_code || 'бонус'))
    : 'Награда';
  host.innerHTML = `
    <div class="page-heading season-heading">
      <div class="eyebrow">FLAMEXBOT · SEASON PASS</div>
      <h1>${esc(season.title)} 🎟️</h1>
      <p class="muted">90 дней активности, 30 уровней и две дорожки наград. Выполняй задания, набирай XP и забирай призы.</p>
      <div class="season-meta"><span>⏳ Осталось дней: <b>${daysLeft}</b></span><span>🏆 Наград получено: <b id="season-claimed-count">${claimed.size}</b></span></div>
    </div>
    <section class="business-card season-progress-card">
      <div class="level-line"><div><small>ТВОЙ УРОВЕНЬ СЕЗОНА</small><h2>Уровень ${currentLevel} <span class="season-level-total">/ 30</span></h2></div><strong>${totalXp.toLocaleString('ru-RU')} XP</strong></div>
      <div class="xp-track"><span style="width:${Math.min(100, xpInLevel)}%"></span></div>
      <div class="level-foot"><small>${currentLevel >= 30 ? 'Максимальный уровень достигнут' : 'До следующего уровня: ' + (100 - xpInLevel) + ' XP'} · Баланс: <b id="season-balance">${balance.toLocaleString('ru-RU')}</b> монет</small><b>${tier === 'pro' ? '💎 PRO PASS' : 'FREE PASS'}</b></div>
    </section>
    <section class="business-card season-missions-link">
      <div><div class="eyebrow">ПОЛУЧАЙ СЕЗОННЫЙ XP</div><b>Ежедневные задания</b><p class="muted">Выполняй задания FLAMEXBOT — получай опыт для уровней сезонного пропуска.</p></div>
      <div class="season-quick-actions"><button type="button" class="outline small" data-go="missions">Открыть задания →</button><button type="button" class="outline small" data-go="leaderboard">🏆 Рейтинг сезона</button></div>
    </section>
    <div class="season-tier-row"><button class="season-tier active" data-season-tier="free">Free Pass</button><button class="season-tier" data-season-tier="pro">💎 Pro Pass</button></div>
    <section class="business-card season-pro-card">
      <div><div class="eyebrow">ДОПОЛНИТЕЛЬНАЯ ДОРОЖКА</div><h3>💎 Pro Pass</h3><p class="muted">Открой вторую дорожку и получай дополнительные награды: Premium-дни, прокрутки и полезные дополнения.</p></div>
      <button class="primary small" id="season-upgrade" ${tier === 'pro' ? 'disabled' : ''}>${tier === 'pro' ? 'Уже куплен' : 'Открыть за ' + proCostLabel + ' монет'}</button>
    </section>
    <div class="season-reward-summary"><span>Доступно наград: <b id="season-ready-count">0</b></span><span>Всего уровней: <b>30</b></span></div>
    <div class="season-level-grid" id="season-level-grid"></div>`;
  let selectedTier = 'free';
  const draw = () => {
    const grid = host.querySelector('#season-level-grid');
    if (!grid) return;
    host.querySelectorAll('[data-season-tier]').forEach(button => button.classList.toggle('active', button.dataset.seasonTier === selectedTier));
    const rows = levels.filter(row => row.pass_tier === selectedTier).sort((a, b) => Number(a.level) - Number(b.level));
    const readyCount = rows.filter(row => currentLevel >= Number(row.level) && !claimed.has(selectedTier + ':' + row.level) && (selectedTier !== 'pro' || tier === 'pro')).length;
    host.querySelector('#season-ready-count').textContent = String(readyCount);
    grid.innerHTML = rows.map(row => {
      const key = selectedTier + ':' + row.level;
      const isClaimed = claimed.has(key);
      const unlocked = hasProgress && currentLevel >= Number(row.level);
      const proLocked = selectedTier === 'pro' && tier !== 'pro';
      const requiredXp = Math.max(0, (Number(row.level) - 1) * 100);
      const ready = unlocked && !proLocked && !isClaimed;
      return `<article class="season-level-card ${isClaimed ? 'claimed' : ready ? 'ready' : 'locked'}">
        <div class="season-level-number">УРОВЕНЬ ${Number(row.level)}</div>
        <b>${esc(labelReward(row))}</b>
        <small>${isClaimed ? 'Награда уже получена' : proLocked ? 'Открой Pro Pass' : !hasProgress ? 'Выполни первое ежедневное задание' : ready ? 'Награда доступна' : 'Нужно ' + requiredXp.toLocaleString('ru-RU') + ' XP'}</small>
        <button type="button" class="${ready ? 'primary' : 'outline'} small" data-claim-season="${Number(row.level)}" ${!ready ? 'disabled' : ''}>${isClaimed ? 'Получено ✓' : proLocked ? 'Нужен Pro Pass' : !hasProgress ? 'Выполни задание' : ready ? 'Забрать награду' : 'Закрыто'}</button>
      </article>`;
    }).join('') || '<div class="empty-state">Для этой дорожки пока не добавлены награды.</div>';
    grid.querySelectorAll('[data-claim-season]').forEach(button => button.addEventListener('click', async () => {
      const level = Number(button.dataset.claimSeason);
      button.disabled = true;
      button.textContent = 'Получаем…';
      try {
        const { data, error } = await supabase.rpc('claim_flamexbot_season_reward', { p_season_id: season.id, p_tier: selectedTier, p_level: level });
        if (error) throw error;
        claimed.add(selectedTier + ':' + level);
        const [freshProgress, freshWallet] = await Promise.all([
          supabase.from('flamexbot_season_pass_progress').select('xp,level,pass_tier').eq('user_id', uid).eq('season_id', season.id).maybeSingle(),
          supabase.from('flamexbot_wallets').select('balance').eq('user_id', uid).maybeSingle()
        ]);
        if (freshProgress.data) { progress = freshProgress.data; tier = progress.pass_tier || tier; }
        if (freshWallet.data) balance = Number(freshWallet.data.balance || 0);
        const balanceNode = host.querySelector('#season-balance');
        if (balanceNode) balanceNode.textContent = balance.toLocaleString('ru-RU');
        const claimedNode = host.querySelector('#season-claimed-count');
        if (claimedNode) claimedNode.textContent = String(claimed.size);
        celebrateSeasonReward();
        toast('🎉 Получено: ' + labelReward({ reward_type: data.reward_type, reward_amount: data.reward_amount, reward_payload: data.reward_payload || {} }));
        draw();
      } catch (error) {
        toast(error?.message || 'Не удалось получить награду.');
        button.disabled = false;
        button.textContent = 'Повторить';
      }
    }));
  };
  host.querySelectorAll('[data-season-tier]').forEach(button => button.addEventListener('click', () => { selectedTier = button.dataset.seasonTier; draw(); }));
  host.querySelector('#season-upgrade')?.addEventListener('click', async () => {
    const button = host.querySelector('#season-upgrade');
    if (!button || tier === 'pro') return;
    button.disabled = true;
    button.textContent = 'Открываем…';
    try {
      const { error } = await supabase.rpc('upgrade_flamexbot_season_pass', { p_season_id: season.id, p_cost: Number(season.pro_cost||500) });
      if (error) throw error;
      const [freshProgress, freshWallet] = await Promise.all([
        supabase.from('flamexbot_season_pass_progress').select('xp,level,pass_tier').eq('user_id', uid).eq('season_id', season.id).maybeSingle(),
        supabase.from('flamexbot_wallets').select('balance').eq('user_id', uid).maybeSingle()
      ]);
      if (freshProgress.data) { progress = freshProgress.data; tier = progress.pass_tier || 'pro'; }
      if (freshWallet.data) balance = Number(freshWallet.data.balance || 0);
      toast('💎 Pro Pass успешно открыт!');
      await renderSeasonPass(host);
    } catch (error) {
      toast(error?.message?.includes('insufficient balance') ? 'Недостаточно монет. Пополни баланс.' : error?.message || 'Не удалось открыть Pro Pass.');
      button.disabled = false;
      button.textContent = 'Открыть за 500 монет';
    }
  });
  draw();
}
async function renderBotBanners(host) {
  const {data:rows,error}=await supabase.from('flamexbot_bot_banners')
    .select('banner_key,image_url,caption,enabled').order('banner_key');
  if(error){
    host.innerHTML='<div class="page-heading"><div class="eyebrow">FOUNDER SETTINGS</div><h1>Баннеры бота</h1></div><div class="business-warning">'+esc(error.message)+'</div>';
    return;
  }
  const map=new Map((rows||[]).map(item=>[item.banner_key,item]));
  const cards=['start','instruction'].map(key=>{
    const item=map.get(key)||{image_url:'',caption:'',enabled:true};
    const title=key==='start'?'Приветствие /start':'Инструкция';
    return `<form class="business-card banner-form" data-banner-key="${key}">
      <div class="banner-form-heading"><div><div class="eyebrow">${key==='start'?'WELCOME BANNER':'HELP BANNER'}</div><h2>${title}</h2></div><span class="admin-secure">FLAMEXBOT</span></div>
      <div class="banner-preview">
        <div class="banner-preview-media" data-banner-preview-media>${item.image_url?`<img src="${esc(item.image_url)}" alt="Предпросмотр баннера">`:'Предпросмотр изображения'}</div>
        <p class="banner-preview-caption" data-banner-preview-caption>${esc(item.caption||'Текст подписи появится здесь')}</p>
      </div>
      <label>Ссылка на изображение <input name="image_url" type="url" value="${esc(item.image_url||'')}" placeholder="https://…"></label>
      <label>Или загрузить изображение <input name="banner_file" type="file" accept="image/png,image/jpeg,image/webp,image/gif"><small>PNG, JPG, WEBP или GIF · до 5 МБ</small></label>
      <label>Текст подписи <textarea name="caption" maxlength="900" rows="4" placeholder="Напиши текст, который увидят пользователи…">${esc(item.caption||'')}</textarea><small><span data-caption-count>${(item.caption||'').length}</span> / 900 символов</small></label>
      <label class="admin-owner-setting"><span><b>Баннер включён</b><small>Если отключить, бот отправит обычное текстовое сообщение.</small></span><input type="checkbox" name="enabled" ${item.enabled?'checked':''}></label>
      <button class="primary" type="submit">Сохранить баннер</button>
      <p class="season-editor-status" data-banner-status aria-live="polite"></p>
    </form>`;
  }).join('');
  host.innerHTML=`<div class="page-heading"><div class="eyebrow">FOUNDER SETTINGS · BOT APPEARANCE</div><h1>Баннеры бота</h1><p class="muted">Отдельно настрой приветствие /start и инструкцию. Сразу виден предпросмотр, а загруженное изображение сохраняется в хранилище FLAMEXBOT.</p></div><div class="banner-editor-grid">${cards}</div>`;
  host.querySelectorAll('[data-banner-key]').forEach(form=>{
    const urlInput=form.querySelector('[name="image_url"]');
    const fileInput=form.querySelector('[name="banner_file"]');
    const captionInput=form.querySelector('[name="caption"]');
    const previewMedia=form.querySelector('[data-banner-preview-media]');
    const previewCaption=form.querySelector('[data-banner-preview-caption]');
    const captionCount=form.querySelector('[data-caption-count]');
    let localPreviewUrl=null;
    const updatePreview=()=>{
      previewCaption.textContent=captionInput.value||'Текст подписи появится здесь';
      captionCount.textContent=String(captionInput.value.length);
      if(localPreviewUrl){URL.revokeObjectURL(localPreviewUrl);localPreviewUrl=null;}
      const file=fileInput.files?.[0];
      const src=file?(localPreviewUrl=URL.createObjectURL(file)):urlInput.value.trim();
      previewMedia.innerHTML=src?`<img src="${esc(src)}" alt="Предпросмотр баннера">`:'Предпросмотр изображения';
    };
    urlInput.addEventListener('input',updatePreview);
    fileInput.addEventListener('change',updatePreview);
    captionInput.addEventListener('input',updatePreview);
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      const button=form.querySelector('button[type="submit"]');
      const status=form.querySelector('[data-banner-status]');
      const fd=new FormData(form);
      const key=form.dataset.bannerKey;
      let image=String(fd.get('image_url')||'').trim();
      const file=fileInput.files?.[0];
      if(image&&!/^https:\/\//i.test(image)){status.textContent='Нужна HTTPS-ссылка на изображение.';return;}
      button.disabled=true;button.textContent='Сохраняем…';status.textContent='';
      try{
        if(file){
          const allowed=['image/png','image/jpeg','image/webp','image/gif'];
          if(!allowed.includes(file.type)||file.size>5*1024*1024)throw new Error('Подходит PNG, JPG, WEBP или GIF размером до 5 МБ.');
          const ext=({'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif'})[file.type];
          const path=key+'/'+crypto.randomUUID()+'.'+ext;
          const {error:uploadError}=await supabase.storage.from('flamexbot-banners').upload(path,file,{upsert:true,contentType:file.type});
          if(uploadError)throw uploadError;
          image=supabase.storage.from('flamexbot-banners').getPublicUrl(path).data.publicUrl;
        }
        const {error:saveError}=await supabase.from('flamexbot_bot_banners').upsert({
          banner_key:key,image_url:image||null,caption:String(fd.get('caption')||''),
          enabled:fd.get('enabled')==='on',updated_by:state.session.user.id,updated_at:new Date().toISOString()
        },{onConflict:'banner_key'});
        if(saveError)throw saveError;
        toast('Баннер сохранён');
        status.textContent='Сохранено. Предпросмотр обновлён.';
        if(image)urlInput.value=image;
        updatePreview();
      }catch(error){status.textContent=error?.message||'Не удалось сохранить баннер';}
      finally{button.disabled=false;button.textContent='Сохранить баннер';}
    });
    form.addEventListener('remove',()=>{if(localPreviewUrl)URL.revokeObjectURL(localPreviewUrl);},{once:true});
  });
}

async function startPresence(session) {
  if (state.presenceChannel) { await supabase.removeChannel(state.presenceChannel); state.presenceChannel=null; }
  state.onlineUserIds=[];
  if (!session?.user?.id) return;
  const uid=session.user.id;
  const channel=supabase.channel('flamexbot-presence',{config:{presence:{key:uid}}});
  const refresh=()=>{
    const presence=channel.presenceState();
    state.onlineUserIds=[...new Set(Object.values(presence).flat().filter(meta=>meta.online!==false).map(meta=>meta.user_id).filter(id=>id&&id!==uid))];
    const host=document.querySelector('#page-content');

  };
  channel.on('presence',{event:'sync'},refresh);
  channel.on('presence',{event:'join'},refresh);
  channel.on('presence',{event:'leave'},refresh);
  state.presenceChannel=channel;
  channel.subscribe(async status=>{
    if(status==='SUBSCRIBED') {
      await channel.track({user_id:uid,online:!document.hidden,seen_at:new Date().toISOString()});
    }
  });
}
document.addEventListener('visibilitychange',()=>{
  const channel=state.presenceChannel;
  if(channel&&state.session?.user?.id) channel.track({user_id:state.session.user.id,online:!document.hidden,seen_at:new Date().toISOString()});
});

async function startModerationRealtime(session) {
  if(state.moderationChannel){await supabase.removeChannel(state.moderationChannel);state.moderationChannel=null;}
  if(!session?.user?.id)return;
  const uid=session.user.id;
  const channel=supabase.channel(`flamexbot-moderation-${uid}`)
    .on('postgres_changes',{event:'UPDATE',schema:'public',table:'profiles',filter:`id=eq.${uid}`},async payload=>{
      const profile=payload.new||{};
      if(profile.is_banned){
        state.blockedReason=profile.ban_reason||'Этот аккаунт заблокирован администрацией FLAMEXBOT.';
        await supabase.auth.signOut();
        renderBlockedScreen();
      }
    })
    .subscribe(status=>{if(status==='SUBSCRIBED')console.info('FLAMEXBOT moderation watch active');});
  state.moderationChannel=channel;
}

async function startNotificationRealtime(session) {
  if(state.notificationChannel){await supabase.removeChannel(state.notificationChannel);state.notificationChannel=null;}
  if(!session?.user?.id)return;
  const uid=session.user.id;
  const readAt=new Date().toISOString();
  const {error:existingError}=await supabase.from('notifications').update({read_at:readAt}).eq('user_id',uid).is('read_at',null);
  if(existingError)console.warn('Auto-read existing notifications:',existingError.message);
  const channel=supabase.channel(`flamexbot-notifications-${uid}`)
    .on('postgres_changes',{event:'INSERT',schema:'public',table:'notifications',filter:`user_id=eq.${uid}`},async payload=>{
      const n=payload.new||{};
      if(!n.id||n.read_at)return;
      else if(n.type==='season_event_new')toast('🎯 '+(n.title||'Новое сезонное событие'));
      else if(n.type==='season_event_reminder')toast('⏳ '+(n.title||'Событие скоро закончится')+(n.body?' · '+n.body:''));
      else if(n.type==='season_event_final')toast('📊 '+(n.title||'Итоги сезонного события')+(n.body?' · '+n.body:''));
      else if(n.type==='season_event_reward')toast('🏆 '+(n.title||'Награда за событие')+(n.body?' · '+n.body:''));
      else if(n.type==='season_promo')toast('🎟️ '+(n.title||'Промокод активирован')+(n.body?' · '+n.body:''));
      const {error}=await supabase.from('notifications').update({read_at:new Date().toISOString()}).eq('id',n.id).eq('user_id',uid);
      if(error)console.warn('Auto-read notification:',error.message);
    })
    .subscribe(status=>{if(status==='SUBSCRIBED')console.info('FLAMEXBOT notifications auto-read enabled');});
  state.notificationChannel=channel;
}


async function clearUserScopedState() {
  const channels=[
    state.businessChatChannel,state.businessListChannel,state.presenceChannel,
    state.notificationChannel,state.moderationChannel
  ].filter(Boolean);
  await Promise.all(channels.map(channel=>supabase.removeChannel(channel).catch(()=>null)));
  state.messageRefreshTimers.forEach(timer=>clearTimeout(timer));
  state.messageRefreshTimers.clear();
  if(state.businessListRefreshTimer)clearTimeout(state.businessListRefreshTimer);
  state.businessListRefreshTimer=null;
  state.businessChatChannel=null;
  state.businessListChannel=null;
  state.presenceChannel=null;
  state.notificationChannel=null;
  state.moderationChannel=null;
  state.messageRefreshInFlight.clear();
  state.messageRefreshPending.clear();
  state.businessMediaUrlCache.clear();
  state.avatarRefreshAttempted.clear();
  state.profile=null;
  state.profileBadges=[];
  state.profileTitles=[];
  state.recapData=null;
  state.directoryQuery='';
  state.directoryOffset=0;
  state.subscription=null;
  state.businessConnection=null;
  state.businessRights=null;
  state.isAdmin=false;
  state.isSupportStaff=false;
  state.isSupportAdmin=false;
  state.streaks=[];
  state.businessChats=[];
  state.activeBusinessChat=null;
  state.groupStickerContext=null;
  for (const url of state.groupStickerPreviewUrls.values()) URL.revokeObjectURL(url);
  state.groupStickerPreviewUrls.clear();
  state.page='home';
  state.pageStack=[];
  syncMiniAppBackButton();
  state.businessMessages=[];
  state.businessMessagesHasMore=false;
  state.businessMessagesLoadingOlder=false;
  state.businessMessagesInitialLoaded=false;
  state.businessMessagesOldestAt=null;
  state.onlineUserIds=[];
  state.notificationCount=0;
  state.session=null;
}

async function boot(session) {
  const nextUserId=session?.user?.id||null;
  const currentUserId=state.session?.user?.id||null;
  if(!session||(currentUserId&&nextUserId!==currentUserId))await clearUserScopedState();
  state.session=session;
  const access = await checkRequiredAppAccess();
  state.access = access;
  if (access.reason === 'banned') {
    state.blockedReason = 'Этот аккаунт временно заблокирован администрацией FLAMEXBOT.';
    if (session) await supabase.auth.signOut();
    renderBlockedScreen();
    return;
  }
  if (access.reason === 'invalid_session' && session) {
    await supabase.auth.signOut();
    state.session = null;
    renderAuth({ registration: true });
    return;
  }
  if (access.subscribed !== true) { renderSubscriptionGate(access); return; }
  if (!session) {
    if (state.blockedReason) renderBlockedScreen();
    else renderAuth({ registration: access.registered !== true });
    return;
  }
  if (access.registered !== true || access.session_matches !== true) {
    await supabase.auth.signOut();
    state.session = null;
    renderAuth({ registration: access.registered !== true });
    return;
  }
  const telegramInitData = window.Telegram?.WebApp?.initData || '';
  state.groupStickerContext = getTelegramGroupContext(telegramInitData);
  const telegramInitParams = telegramInitData ? new URLSearchParams(telegramInitData) : new URLSearchParams();
  const startParam = telegramInitParams.get('start_param') || new URLSearchParams(window.location.search).get('tgWebAppStartParam') || '';
  if (startParam === 'group_stickers' && state.groupStickerContext) state.page = 'group_stickers';
  else if (startParam === 'stickers') state.page = 'sticker_pack';
  else if (startParam === 'profile') state.page = 'profile';
  if(nextUserId===currentUserId&&document.querySelector('.app-layout')) {
    if (state.page === 'group_stickers' && state.groupStickerContext) navigateTo('group_stickers');
    else if (startParam === 'stickers' || startParam === 'profile') navigateTo(state.page);
    return;
  }
  if (telegramInitData && session?.access_token) {
    const { error: profileSyncError } = await supabase.functions.invoke('flamexbot-profile-sync', {
      body: { initData: telegramInitData },
      headers: { Authorization: 'Bearer ' + session.access_token },
    });
    if (profileSyncError) console.warn('Telegram profile refresh:', profileSyncError.message);
  }
  app.innerHTML=`<main class="app-boot-loading"><div class="loader-mark"><span>✦</span><i></i><b></b></div><h2>FLAMEXBOT</h2><p>Подготавливаем твоё пространство…</p></main>`;
  const [profileResult,preferencesResult,badgesResult,subscriptionResult,adminResult,supportStaffResult]=await Promise.all([
    supabase.from('profiles').select('*').eq('id',session.user.id).maybeSingle(),
    supabase.from('flamexbot_user_preferences').select('timezone_offset').eq('profile_id',session.user.id).maybeSingle(),
    supabase.from('profile_badges').select('badge_code').eq('user_id',session.user.id),
    supabase.from('user_subscriptions').select('plan,starts_at,expires_at').eq('user_id',session.user.id).maybeSingle(),
    supabase.rpc('is_flamexbot_admin'),
    supabase.from('flamexbot_support_staff').select('role,is_active').eq('profile_id',session.user.id).maybeSingle()
  ]);
  if(profileResult.error)console.warn('Profile load:',profileResult.error.message);
  if(profileResult.data?.is_banned){
    state.blockedReason=profileResult.data.ban_reason||'Этот аккаунт временно заблокирован администрацией FLAMEXBOT.';
    await supabase.auth.signOut();
    renderBlockedScreen();
    return;
  }
  state.blockedReason=null;
  const data=profileResult.data;
  state.profile={...(data||{username:session.user.email?.split('@')[0]||'Flame user'}),timezone_offset:preferencesResult.data?.timezone_offset??3};
  state.profileBadges=(badgesResult.data||[]).map(x=>x.badge_code).filter(code=>!['founder','developer','premium'].includes(code));
  const {data:ownPublicSummary}=await supabase.rpc('flamexbot_public_profiles_by_ids',{p_profile_ids:[session.user.id]});
  state.profileTitles=ownPublicSummary?.[0]?.title_codes||[];
  try {
    if(!(await gatePin(session)))return;
  } catch(error) {
    console.error('FLAMEXBOT PIN service:',error?.message||error);
    app.innerHTML=`<main class="config-screen"><div class="brand"><span class="brand-mark">✦</span> FLAMEXBOT</div><h1>Проверка PIN временно недоступна</h1><p>Не удалось безопасно проверить защиту аккаунта. Доступ не открыт. Проверь подключение и повтори попытку.</p><button class="primary" id="retry-pin-service" type="button">Повторить проверку</button><button class="outline" id="logout-pin-service" type="button">Выйти из аккаунта</button></main>`;
    document.querySelector('#retry-pin-service')?.addEventListener('click',()=>boot(session));
    document.querySelector('#logout-pin-service')?.addEventListener('click',async()=>{await supabase.auth.signOut();});
    return;
  }
  if(isFounderProfile(state.profile)&&!state.webhookSetupAttempted){
    state.webhookSetupAttempted=true;
    supabase.functions.invoke('setup-flamexbot-webhook').then(({error})=>{
      if(error)console.warn('Telegram webhook setup:',error.message);
    });
  }
  const subscription=subscriptionResult.data;
  state.subscription=subscription&&(!subscription.expires_at||new Date(subscription.expires_at).getTime()>Date.now())?subscription:{plan:'free',expires_at:null};
  applyTheme(state.profile.theme);
  state.isAdmin=!adminResult.error&&adminResult.data===true;
  state.isSupportStaff=!supportStaffResult.error&&supportStaffResult.data?.is_active===true;
  state.isSupportAdmin=state.isAdmin||(state.isSupportStaff&&['support_admin','owner'].includes(String(supportStaffResult.data?.role||'')));
  renderApp();
  startNewYearEventStatusPolling();
  Promise.all([
    supabase.rpc('sync_flamexbot_achievements').then(({error})=>{if(error)console.warn('Achievement sync:',error.message);}),
    startPresence(session),startNotificationRealtime(session),startModerationRealtime(session)
  ]).catch(error=>console.warn('FLAMEXBOT background initialization:',error?.message||error));
}

if (!supabase) {
  app.innerHTML = `<main class="config-screen"><div class="brand"><span class="brand-mark">✦</span> FLAMEXBOT</div><h1>Сервис временно недоступен.</h1><p>Не удалось запустить приложение. Обнови страницу или попробуй немного позже.</p></main>`;
} else {
  supabase.auth.onAuthStateChange((event,session)=>{
    const nextId=session?.user?.id||null;
    const currentId=state.session?.user?.id||null;
    if(event==='INITIAL_SESSION'||event==='SIGNED_OUT'||nextId!==currentId){
      queueMicrotask(()=>boot(session));
    }else{
      state.session=session;
    }
  });
}
