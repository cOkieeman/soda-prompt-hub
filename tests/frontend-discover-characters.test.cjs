const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const source = file => readFileSync(path.join(__dirname, '../src/prompt_hub', file), 'utf8');
const discovery = source('search_web.py');
const searchScript = discovery.split('<script>')[1].split('</script>')[0];
const browser = source('web_assets/character_browser.js');
const escapeHtml = text => String(text ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const tick = () => new Promise(resolve => setImmediate(resolve));

function element() {
  const children = new Map();
  return {
    value:'', textContent:'', innerHTML:'', dataset:{}, handlers:{}, isConnected:true, options:[],
    classList:{add(){}, remove(){}, toggle(){}}, focus(){}, setAttribute(key, value){ this[key] = value; },
    removeAttribute(key){ delete this[key]; },
    addEventListener(name, handler){ this.handlers[name] = handler; },
    emit(name, props = {}){ return this.handlers[name]({target:this, preventDefault(){}, ...props}); },
    click(){ return this.emit('click'); },
    showModal(){ this.open = true; },
    close(){ this.open = false; this.emit('close'); },
    remove(){ this.isConnected = false; },
    append(child){ this.child = child; },
    querySelector(selector){
      if (!children.has(selector)) children.set(selector, element());
      return children.get(selector);
    },
  };
}

function discover(respond) {
  const requests = [], revoked = [], window = element();
  const fields = new Map([...discovery.matchAll(/ id="([^"]+)"/g)].map(([,id]) => ['#'+id, element()]));
  const $ = id => { assert.ok(fields.has(id), 'Missing '+id); return fields.get(id); };
  const modes = Object.fromEntries(['text','visual','clusters'].map(mode => [mode,{...element(),dataset:{discoveryMode:mode}}]));
  const document = {querySelectorAll:() => Object.values(modes)};
  const fetch = async (url, options) => {
    requests.push({url, options});
    const result = await respond(url, options);
    return {ok:true, json:async () => result ?? []};
  };
  const URL = {createObjectURL:file => 'blob:'+file.name, revokeObjectURL:url => revoked.push(url)};
  vm.runInNewContext(searchScript, {window, document, $, fetch, URL, URLSearchParams, escapeHtml, formatNumber:String});
  return {window, $, modes, requests, revoked};
}

test('preview requires safe local entries and a failed optional model status leaves text search usable', async () => {
  const entry = (title, safety, thumbnail_url, rating = safety) => ({title, safety, visuals:[{thumbnail_url, safety:rating}]});
  const path = '/media/local/thumbnail/cover.png';
  const {window,$,requests} = discover(url => {
    if (url.includes('/status')) throw Error('offline');
    return {results:[
      entry('Allowed', 'sfw', path), entry('Unknown', 'unrated', path), entry('Mismatch', 'sfw', path, 'adult'),
      entry('External', 'sfw', 'https://example.com/image.png'), entry('Offsite', 'sfw', '//example.com/x'),
    ]};
  });
  assert.equal(requests.length, 0);
  await window.ensureHybridSearch();
  await tick();
  assert.ok(requests.some(request => request.url === '/api/search?has_visual=true&safety=sfw&limit=12'));
  assert.equal($('#discoveryIndexTitle').textContent, '暂时无法读取图片索引');
  assert.match($('#discoveryGroups').innerHTML, /Allowed/);
  assert.doesNotMatch($('#discoveryGroups').innerHTML, /Unknown|Mismatch|External|Offsite|example\.com/);
  assert.match(discovery, /<details class="discovery-settings" id="discoverySettings">/);
  assert.ok(discovery.indexOf('id="discoveryQuery"') < discovery.indexOf('id="discoverySettings"'));
});

test('late previews cannot replace a query and repeated keyword results do not duplicate private text', async () => {
  let finish;
  const delayed = new Promise(resolve => { finish = resolve; });
  const hit = {title:'<private>', source_id:'a', external_id:'1', content:'<script>hidden</script>'};
  const {window,$,requests} = discover(url => {
    if (url.startsWith('/api/search?')) return delayed;
    if (url.includes('/status')) return {model:{available:false}};
    return {groups:[
      {key:'prompt_library',label:'A',results:[hit]},
      {key:'visual_references',label:'B',results:[hit,{...hit, title:'Other', source_id:'b'}]},
      {key:'windows_loras',label:'C',results:[]},
    ]};
  });
  await window.ensureHybridSearch();
  $('#discoveryQuery').value = '  moon  ';
  $('#discoverySafety').value = 'sfw';
  await $('#discoverySearchForm').emit('submit');
  assert.deepEqual(JSON.parse(requests.at(-1).options.body), {query:'moon',safety:'sfw',limit:24});
  finish({results:[{title:'Old',safety:'sfw',visuals:[{safety:'sfw',thumbnail_url:'/media/base/thumbnail/p.png'}]}]});
  await tick();
  const result = $('#discoveryGroups').innerHTML;
  assert.equal(result.match(/&lt;private&gt;/g)?.length, 1);
  assert.match(result, /Other/);
  assert.doesNotMatch(result, /<script>|Old|当前没有结果/);
});

test('reference drops validate size and type, require a search action, and release replaced preview URLs', async () => {
  const item = {asset_type:'gallery_image', title:'Gallery match', metadata:{media_url:'/api/gallery/assets/x/media/thumbnail'}};
  const {modes,$,requests,revoked} = discover(url => url.startsWith('/api/visual-search/query') ? {matches:[item],groups:[]} : []);
  modes.visual.click();
  const file = {name:'local.png',type:'image/png',size:2048};
  const drop = value => $('#visualDropZone').emit('drop',{dataTransfer:{files:[value]}});
  drop({...file,type:'image/svg+xml'});
  drop({...file,size:25 * 1024 * 1024 + 1});
  assert.equal($('#visualQueryPreview').src, undefined);
  drop({...file,name:'first.png'});
  drop(file);
  assert.equal($('#visualQueryPreview').src, 'blob:local.png');
  assert.equal(requests.filter(request=>request.options.method === 'POST').length, 0);
  await $('#visualQueryButton').click();
  assert.equal(requests.at(-1).options.body, file);
  assert.match($('#discoveryGroups').innerHTML, /Gallery match/);
  $('#visualClearButton').click();
  assert.equal($('#visualQueryButton').disabled, true);
  assert.equal($('#visualQueryPreview').src, undefined);
  assert.deepEqual(revoked, ['blob:first.png','blob:local.png']);
});

test('changing modes suppresses results and errors from an earlier search', async () => {
  let fail;
  const pending = new Promise((_, reject) => { fail = reject; });
  const {modes,$} = discover(() => pending);
  $('#discoveryQuery').value = 'moon';
  const search = $('#discoverySearchForm').emit('submit');
  modes.clusters.click();
  fail(Error('stale response'));
  await search;
  assert.equal($('#visualClusterPanel').hidden, false);
  assert.equal($('#discoverySearchForm').hidden, true);
  assert.doesNotMatch($('#discoveryStatus').textContent, /stale response/);
});

function characters(read) {
  const body = element(), window = {};
  const document = {body, createElement:element};
  vm.runInNewContext(browser, {window, document, URL, escapeHtml, formatNumber:String, fetchJsonWithTimeout:read});
  return {api:window.SodaCharacters, body};
}

test('portrait cards escape imported text, ignore unsafe URLs, and use local gallery images when needed', async () => {
  const item = {character_id:'id /1', name:'<name>', world:'<world>', avatar:'https://example.com/face.png', gallery_count:4};
  const requests = [];
  const {api} = characters(async url => {
    requests.push(url);
    return {...item, profile:{gallery:[{url:'javascript:void(1)'},{url:'data:image/svg+xml;base64,AX=='},
      {url:'/media/x/thumbnail/../../admin'},{url:'data:image/webp;base64,YQ=='}]}};
  });
  const html = api.card(item, 0);
  assert.match(html, /&lt;name&gt;/);
  assert.match(html, /data-character-create/);
  assert.match(html, /data-character-action="details"/);
  assert.doesNotMatch(html, /<img[^>]*loading="lazy"/, "hidden portraits load when the observer fires");
  assert.doesNotMatch(html, /<world>|example\.com/);
  const card = element();
  card.dataset.characterIndex = '0';
  api.attach({querySelectorAll:() => [card]}, [item]);
  await tick();
  assert.deepEqual(requests, ['/api/oc-manager/characters/id%20%2F1']);
  assert.equal(card.querySelector('img').src, 'data:image/webp;base64,YQ==');
});

test('drawer waits for consent on external artwork, escapes profile data and uses the existing creation button', async () => {
  const item = {character_id:'a', name:'Name', story:'<story>', avatar:'https://example.com/file.png',
    prompts:[{label:'<title>',text:'<prompt>'}],profile:{modules:[{title:'<name>',body:'<module>'}]}};
  const {api,body} = characters(async () => item);
  const card = element();
  let started = 0;
  card.querySelector('[data-character-create]').click = () => { started++; };
  await api.open(item, card);
  const drawer = body.child;
  assert.equal(drawer.open, true);
  const html = drawer.querySelector('.oc-data').innerHTML;
  assert.match(html, /&lt;prompt&gt;/);
  assert.doesNotMatch(html, /<story>|<title>|<module>/);
  const gallery = drawer.querySelector('.oc-gallery');
  const frame = gallery.querySelector('.oc-display');
  assert.equal(frame.child, undefined);
  assert.match(frame.innerHTML, /加载外链立绘.*example\.com/);
  gallery.onclick({target:{closest:selector=>selector === '[data-load]'}});
  assert.equal(frame.child.referrerPolicy, 'no-referrer');
  assert.equal(frame.child.src, item.avatar);
  drawer.emit('click',{target:{closest:selector=>selector === '[data-start-oc]'}});
  assert.equal(started, 1);
  assert.equal(drawer.open, false);
});

test('leaving the character library suppresses a pending drawer response', async () => {
  let finish;
  const delayed = new Promise(resolve => { finish = resolve; });
  const {api,body} = characters(() => delayed);
  const opened = api.open({character_id:'first'}, element());
  const drawer = body.child;
  api.leave();
  finish({story:'old details'});
  await opened;
  assert.equal(drawer.open, false);
  assert.doesNotMatch(drawer.querySelector('.oc-data').innerHTML, /old details/);
});
