const {Plugin,ItemView,Modal,Notice,setIcon}=require('obsidian');
const TYPE='ipms-filter-graph';
const DICT='검색 선택값 사전.md';
const PROPS={권리:'적용권리'};
const DATA_VALUES=['적용권리','상태'];
const arr=v=>v==null?[]:Array.isArray(v)?v.map(String):[String(v)];
const collator=new Intl.Collator('ko',{numeric:true,sensitivity:'base'});
function sortDocuments(rows,key='문서명',direction='asc'){
 const value=x=>key==='문서명'?x.f.basename:arr(x.m[key]).filter(v=>v.trim()).join(' · ')||(key==='상태'?'미지정':'');
 return [...rows].sort((a,b)=>{
 const av=value(a),bv=value(b);
 if(!av!==!bv)return av?-1:1;
 return collator.compare(av,bv)*(direction==='desc'?-1:1)||collator.compare(a.f.basename,b.f.basename)||collator.compare(a.f.path,b.f.path);
 });
}
function toggleFilter(s,key,val,exclude=false){
 s.excluded=s.excluded||{};
 const selected=arr(s[key]);
 if(exclude){const values=arr(s.excluded[key]);s.excluded[key]=values.includes(val)?values.filter(x=>x!==val):[...values,val];s[key]=selected.filter(x=>x!==val);}
 else{s.excluded[key]=arr(s.excluded[key]).filter(x=>x!==val);s[key]=selected.includes(val)?selected.filter(x=>x!==val):[...selected,val];}
}
function matches(meta,s,props){
 if(props.some(k=>arr(meta[k]).some(x=>arr(s.excluded?.[k]).includes(x))))return false;
 return props.every(k=>{
 const values=arr(meta[k]),selected=arr(s[k]);
 if(k==='적용권리'&&values.includes('전체'))return s.common;
 return !selected.length||values.some(x=>selected.includes(x));
 });
}
function parseDict(text){
 const head=[],groups=[];let group=null;
 for(const line of text.split(/\r?\n/)){
 const title=/^##\s+(.+?)\s*$/.exec(line),item=/^\s*[-*+]\s+(.+?)\s*$/.exec(line);
 if(title){const label=title[1];group={key:label,label,prop:PROPS[label]||label,values:[]};groups.push(group);}
 else if(group){if(item&&!group.values.includes(item[1]))group.values.push(item[1]);}
 else head.push(line);
 }
 return {head,groups};
}
function dictText({head,groups}){
 return head.join('\n').trimEnd()+groups.map(g=>'\n\n## '+g.label+g.values.map(v=>'\n- '+v).join('')).join('')+'\n';
}
function confirmBox(app,text,ok,warning=false){
 return new Promise(resolve=>{
 const modal=new Modal(app);let result=false;
 modal.contentEl.createEl('p',{text});
 const buttons=modal.contentEl.createDiv({cls:'modal-button-container'});
 buttons.createEl('button',{text:ok,cls:warning?'mod-warning':'mod-cta'}).onclick=()=>{result=true;modal.close();};
 buttons.createEl('button',{text:'취소'}).onclick=()=>modal.close();
 modal.onClose=()=>resolve(result);
 modal.open();
 });
}
class GraphView extends ItemView{
 constructor(leaf,plugin){super(leaf);this.plugin=plugin;this.s={common:true,...plugin.saved};this.query='';this.editing=false;this.inline=null;}
 getViewType(){return TYPE;}
 getDisplayText(){return '문서 탐색기';}
 getIcon(){return 'git-fork';}
 async onOpen(){
 this.contentEl.empty();this.contentEl.addClass('ipms-graph');
 this.panel=this.contentEl.createDiv({cls:'ipms-panel'});
 this.main=this.contentEl.createDiv({cls:'ipms-main'});
 this.registerEvent(this.app.metadataCache.on('resolved',()=>this.render()));
 for(const name of ['create','modify','delete','rename'])this.registerEvent(this.app.vault.on(name,(f,old)=>{if(f.path===DICT||old===DICT)this.loadDict();}));
 await this.loadDict();
 }
 dictFile(){return this.app.vault.getAbstractFileByPath(DICT);}
 async loadDict(){const file=this.dictFile();this.dict=file?parseDict(await this.app.vault.read(file)):null;this.render();}
 groups(){return this.dict?.groups||[];}
 data(){return this.app.vault.getMarkdownFiles().map(f=>({f,m:this.app.metadataCache.getFileCache(f)?.frontmatter||{}})).filter(x=>x.f.path!==DICT);}
 save(){this.plugin.saved=this.s;this.plugin.saveData(this.s);}
 async writeDict(change){
 await this.app.vault.process(this.dictFile(),text=>{const dict=parseDict(text);change(dict.groups);return dictText(dict);});
 await this.loadDict();
 }
 editGroup(g,change){return this.writeDict(groups=>{const found=groups.find(x=>x.key===g.key);if(found)found.values=change(found.values);});}
 setSaved(prop,change){this.s[prop]=change(arr(this.s[prop]));if(this.s.excluded)this.s.excluded[prop]=change(arr(this.s.excluded[prop]));this.save();}
 addValue(g,val){return this.editGroup(g,values=>[...values,val]);}
 async removeValue(g,val){
 if(!await confirmBox(this.app,`${g.label}에서 '${val}'을 지웁니다. 문서에 적힌 값은 그대로 둡니다.`,'지우기',true))return;
 await this.editGroup(g,values=>values.filter(x=>x!==val));
 this.setSaved(g.prop,list=>list.filter(x=>x!==val));
 }
 async renameValue(g,from,to){
 const key=g.prop;
 const files=this.app.vault.getMarkdownFiles().filter(f=>arr(this.app.metadataCache.getFileCache(f)?.frontmatter?.[key]).includes(from));
 if(!await confirmBox(this.app,`${g.label}의 '${from}'을 '${to}'로 바꿉니다. 이 값을 쓰는 문서 ${files.length}개도 함께 바뀝니다.`,'바꾸기'))return;
 await this.editGroup(g,values=>values.map(x=>x===from?to:x));
 for(const f of files)await this.app.fileManager.processFrontMatter(f,fm=>{fm[key]=Array.isArray(fm[key])?fm[key].map(x=>String(x)===from?to:x):to;});
 this.setSaved(key,list=>list.map(x=>x===from?to:x));
 }
 moveValue(g,val,before){
 return this.editGroup(g,values=>{const order=values.filter(x=>x!==val);order.splice(before==null?order.length:order.indexOf(before),0,val);return order;});
 }
 addGroup(label){return this.writeDict(groups=>{groups.push({key:label,label,values:[]});});}
 async removeGroup(g){
 if(!await confirmBox(this.app,`'${g.label}' 묶음을 지웁니다. 문서에 적힌 값은 그대로 둡니다.`,'지우기',true))return;
 await this.writeDict(groups=>{const i=groups.findIndex(x=>x.key===g.key);if(i>=0)groups.splice(i,1);});
 }
 dropTarget(el,g,before){
 el.ondragover=e=>{if(this.drag?.key===g.key)e.preventDefault();};
 el.ondrop=e=>{e.preventDefault();const drag=this.drag;this.drag=null;if(drag?.key===g.key&&drag.val!==before)this.moveValue(g,drag.val,before);};
 }
 editable(parent,id,initial,taken,onDone,makeButton){
 if(this.inline?.id!==id){makeButton(parent).onclick=()=>{this.inline={id,text:initial};this.render();};return;}
 const input=parent.createEl('input',{type:'text',cls:'ipms-chip-input',value:this.inline.text});
 let done=false;
 const finish=async commit=>{
 if(done)return;done=true;this.inline=null;
 const value=input.value.trim();
 if(commit&&value&&value!==initial){if(taken.includes(value))new Notice('이미 있습니다: '+value);else await onDone(value);}
 this.render();
 };
 input.oninput=()=>{this.inline={id,text:input.value};};
 input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();finish(true);}else if(e.key==='Escape'){e.preventDefault();finish(false);}};
 input.onblur=()=>{if(input.isConnected)finish(true);};
 window.setTimeout(()=>input.focus());
 }
 render(){
 if(!this.panel)return;
 const filterScroll=this.panel.querySelector('.ipms-filter-body')?.scrollTop||0;
 const listScroll=this.main.querySelector('.ipms-results')?.scrollTop||0;
 const active=this.main.ownerDocument.activeElement;
 const searchFocus=active&&this.main.contains(active)&&active.matches('.ipms-search-box input')?[active.selectionStart,active.selectionEnd]:null;
 const data=this.data(),dict=this.dictFile(),groups=this.groups();this.panel.empty();
 const controls=this.panel.createDiv({cls:'ipms-panel-controls'});
 const reset=controls.createEl('button',{text:'필터 초기화'});reset.onclick=()=>{this.s={common:true,sortKey:this.s.sortKey,sortDirection:this.s.sortDirection};this.query='';this.save();this.render();};
 const edit=controls.createEl('button',{text:this.editing?'편집 끝':'편집',cls:this.editing?'ipms-edit-toggle is-editing':'ipms-edit-toggle'});edit.onclick=()=>{this.editing=!this.editing;this.inline=null;this.render();};
 const common=controls.createEl('label',{cls:'ipms-common'});const cb=common.createEl('input',{type:'checkbox'});cb.checked=this.s.common;common.createSpan({text:'공통 문서 포함'});cb.onchange=()=>{this.s.common=cb.checked;this.save();this.draw();};
 if(!dict)this.panel.createDiv({text:DICT+'이 없습니다.',cls:'ipms-empty'});
 const filterBody=this.panel.createDiv({cls:'ipms-filter-body'});
 for(const g of groups){
 const key=g.prop,status=key==='상태';
 const section=(status?this.panel:filterBody).createDiv({cls:status?'ipms-status-footer':'ipms-filter-section'});
 const heading=section.createEl('h4',{text:g.label});
 const chips=section.createDiv({cls:'ipms-chips'});
 if(this.editing){
 const remove=heading.createEl('button',{cls:'ipms-group-remove',attr:{type:'button','aria-label':g.label+' 묶음 지우기',title:'묶음 지우기'}});setIcon(remove,'x');remove.onclick=()=>this.removeGroup(g);
 for(const val of g.values)this.editable(chips,'value\0'+g.key+'\0'+val,val,g.values,to=>this.renameValue(g,val,to),parent=>{
 const chip=parent.createSpan({cls:'ipms-edit-chip',attr:{draggable:'true'}});
 if(status)chip.setAttribute('data-status',val);
 const name=chip.createEl('button',{text:val,cls:'ipms-edit-name',attr:{type:'button',title:'눌러서 이름 바꾸기 · 끌어서 순서 바꾸기'}});
 const remove=chip.createEl('button',{cls:'ipms-edit-remove',attr:{type:'button','aria-label':val+' 지우기',title:'지우기'}});setIcon(remove,'x');remove.onclick=()=>this.removeValue(g,val);
 chip.ondragstart=()=>{this.drag={key:g.key,val};};
 chip.ondragend=()=>{this.drag=null;};
 this.dropTarget(chip,g,val);
 return name;
 });
 this.editable(chips,'add\0'+g.key,'',g.values,val=>this.addValue(g,val),parent=>{const add=parent.createEl('button',{text:'+ 추가',cls:'ipms-edit-add',attr:{type:'button'}});this.dropTarget(add,g,null);return add;});
 continue;
 }
 const fromData=DATA_VALUES.includes(key)?data.flatMap(x=>arr(x.m[key])).filter(x=>x!=='전체'):[];
 const values=[...new Set([...g.values,...fromData,...arr(this.s[key]),...arr(this.s.excluded?.[key])])];
 for(const val of values){
 const excluded=arr(this.s.excluded?.[key]).includes(val),selected=arr(this.s[key]).includes(val);
 const button=chips.createEl('button',{text:val,cls:excluded?'is-excluded':selected?'is-selected':''});
 button.setAttribute('title','좌클릭: 포함 · 우클릭: 제외 (다시 누르면 해제)');
 button.setAttribute('aria-label',val+(excluded?' · 제외됨':selected?' · 포함됨':''));
 button.setAttribute('aria-pressed',String(selected));
 if(status)button.setAttribute('data-status',val);
 button.onclick=()=>{toggleFilter(this.s,key,val);this.save();this.render();};
 button.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();toggleFilter(this.s,key,val,true);this.save();this.render();};
 }
 }
 if(this.editing&&dict)this.editable(filterBody.createDiv({cls:'ipms-filter-section ipms-group-add'}),'group','',groups.map(g=>g.label),label=>this.addGroup(label),parent=>parent.createEl('button',{text:'+ 묶음 추가',cls:'ipms-edit-add',attr:{type:'button'}}));
 filterBody.scrollTop=filterScroll;
 this.draw();
 this.main.querySelector('.ipms-results').scrollTop=listScroll;
 if(searchFocus){const search=this.main.querySelector('.ipms-search-box input');search.focus();search.setSelectionRange(...searchFocus);}
 }
 draw(){
 this.main.empty();
 const toolbar=this.main.createDiv({cls:'ipms-toolbar'});
 const searchBox=toolbar.createDiv({cls:'ipms-search-box'});
 const search=searchBox.createEl('input',{type:'search',placeholder:'문서 제목 검색',value:this.query,attr:{'aria-label':'문서 제목 검색'}});
 const clearSearch=searchBox.createEl('button',{cls:'ipms-search-clear',attr:{type:'button','aria-label':'검색어 지우기',title:'검색어 지우기'}});
 setIcon(clearSearch,'x');
 clearSearch.hidden=!search.value;
 const count=toolbar.createSpan();
 const list=this.main.createDiv({cls:'ipms-results'});
 const update=()=>{
 list.empty();
 const header=list.createDiv({cls:'ipms-list-header'});
 for(const [title,key] of [['상태','상태'],['문서명','문서명'],['적용권리','적용권리'],['단계','단계'],['분류','분류'],['문서종류','문서종류']]){
 const active=(this.s.sortKey||'문서명')===key;
 const descending=this.s.sortDirection==='desc';
 const cell=header.createDiv({attr:{role:'columnheader','aria-sort':active?(descending?'descending':'ascending'):'none'}});
 const button=cell.createEl('button',{cls:'ipms-sort-button',text:title+(active?(descending?' ▼':' ▲'):' ↕'),attr:{'aria-label':title+' '+(active&&!descending?'내림차순':'오름차순')+' 정렬'}});
 button.onclick=()=>{this.s.sortDirection=active&&!descending?'desc':'asc';this.s.sortKey=key;this.save();update();};
 }
 const props=this.groups().map(g=>g.prop);
 const data=this.data().filter(x=>matches(x.m,this.s,props)&&x.f.basename.toLowerCase().includes(this.query.toLowerCase()));
 count.textContent=data.length+'개 문서';
 if(!data.length){list.createDiv({text:'조건에 맞는 문서가 없습니다. 선택한 조건을 줄여보세요.',cls:'ipms-empty'});return;}
 for(const x of sortDocuments(data,this.s.sortKey,this.s.sortDirection)){
 const open=async()=>{
 const workspace=this.app.workspace;
 const documents=workspace.getLeavesOfType('markdown');
 const existing=documents.find(leaf=>(leaf.view?.file?.path||leaf.getViewState().state?.file)===x.f.path);
 if(existing){
 this.documentLeaf=existing;
 await workspace.revealLeaf(existing);
 return;
 }
 const recent=workspace.getMostRecentLeaf();
 const anchor=documents.includes(recent)?recent:documents.includes(this.documentLeaf)?this.documentLeaf:documents[documents.length-1];
 let target;
 if(anchor){
 workspace.setActiveLeaf(anchor,{focus:false});
 target=workspace.getLeaf('tab');
 }else{
 target=workspace.getLeaf('split');
 }
 this.documentLeaf=target;
 await target.openFile(x.f);
 };
 const row=list.createEl('button',{cls:'ipms-result'});
 const statusCell=row.createSpan({cls:'ipms-status-cell'});
 for(const value of arr(x.m.상태).filter(value=>value.trim()).length?arr(x.m.상태).filter(value=>value.trim()):['미지정']){
 statusCell.createSpan({text:value,cls:'ipms-result-status',attr:{'aria-label':'상태: '+value,'data-status':value}});
 }
 row.createSpan({text:x.f.basename,cls:'ipms-result-title'});
 row.createSpan({text:arr(x.m.적용권리).join(' · ')||'—',cls:'ipms-result-rights'});
 row.createSpan({text:arr(x.m.단계).join(' · ')||'—',cls:'ipms-result-stage'});row.createSpan({text:arr(x.m.분류).join(' · ')||'—',cls:'ipms-result-category'});row.createSpan({text:arr(x.m.문서종류).join(' · ')||'—',cls:'ipms-result-doctype'});row.onclick=open;
 }
 };
 search.oninput=()=>{this.query=search.value;clearSearch.hidden=!search.value;update();};
 clearSearch.onclick=()=>{search.value='';this.query='';clearSearch.hidden=true;update();search.focus();};update();
 }
}
module.exports=class extends Plugin{
 async onload(){
 this.saved=await this.loadData()||{};
 this.registerView(TYPE,leaf=>new GraphView(leaf,this));
 const open=async()=>{let leaf=this.app.workspace.getLeavesOfType(TYPE)[0];if(!leaf){leaf=this.app.workspace.getLeaf('tab');await leaf.setViewState({type:TYPE,active:true});}this.app.workspace.revealLeaf(leaf);};
 this.addRibbonIcon('git-fork','문서 탐색기',open);
 this.addCommand({id:'open-filter-graph',name:'문서 탐색기 열기',callback:open});
 }
};
module.exports.matches=matches;

module.exports.sortDocuments=sortDocuments;

module.exports.toggleFilter=toggleFilter;
