import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import ts from 'typescript';
import { tagContactStats } from '../lib/tag-call-report.ts';

test('large unfiltered overview renders without thousands of locale formatter allocations', () => {
  const Original = Intl.DateTimeFormat;
  let constructors=0,formats=0;
  const CountingFormatter = new Proxy(Original,{
    construct(target,args) {
      constructors++;
      const formatter=Reflect.construct(target,args) as Intl.DateTimeFormat;
      const format=formatter.format;
      Object.defineProperty(formatter,'format',{value:(value?: Date | number)=>{formats++;return format(value);}});
      return formatter;
    },
  });
  Intl.DateTimeFormat=CountingFormatter;
  try {
    const require=createRequire(import.meta.url);
    const source=readFileSync(process.env.CFL_DASHBOARD_SOURCE || new URL('../components/tag-dashboard.tsx',import.meta.url),'utf8');
    const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
    const modules: Record<string,unknown>={
      '@/lib/tag-call-report':{tagContactStats},
      './tag-dashboard.module.css':{__esModule:true,default:{}},
      './tag-dashboard-filters':{TagDashboardFilters:()=>null},
    };
    const component={} as {TagDashboard: typeof import('../components/tag-dashboard').TagDashboard};
    new Function('require','exports',compiled)((name:string)=>name in modules?modules[name]:require(name),component);
    const leads=Array.from({length:3500},(_,i)=>({id:`lead:${i}`,leadId:`lead-${i}`,name:`Sample ${i}`,owner:'Owner',workshop:'Workshop',workshopId:'w',createdAt:'2026-12-01T00:00:00Z',deadline:'2026-12-02T00:00:00Z',contact:'Pending',sla:'Overdue',status:'First call pending',closed:false,advice:[],followUpOverdue:false,missingNextAction:true}));
    const view={tag:'LP',username:'sample',monitoring:{generatedAt:'2026-12-16T00:00:00Z',leads,statuses:[]},tables:{Workshops:[],Registrations:leads.map(l=>({Name:l.name,Date:l.createdAt})), 'Call notes':leads.slice(0,400).map(l=>({Name:l.name,Owner:'Owner',Date:l.createdAt,Type:'Call',Contacted:'No','Lead ID':l.leadId}))}};
    const start=performance.now();
    const html=renderToString(createElement(component.TagDashboard,{view:view as unknown as Parameters<typeof component.TagDashboard>[0]['view'],busy:false,error:'',onRefresh:()=>{},onLogout:()=>{}}));
    console.log(JSON.stringify({renderMs:Math.round(performance.now()-start),constructors,formats}));
    assert.match(html,/Lead overview/);
    assert.ok(constructors<=3,`allocated ${constructors} locale formatters`);
    assert.ok(formats<100,`formatted ${formats} dates with no date filter`);
  } finally { Intl.DateTimeFormat=Original; }
});

test('multiple workshop selections combine leads and filter activity and admin records', () => {
  const require = createRequire(import.meta.url);
  const source = readFileSync(new URL('../components/tag-dashboard.tsx', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const react = require('react');
  const workshops = ['a', 'b', 'c'].map(id => ({ 'Workshop ID': id, Workshop: `Workshop ${id}` }));
  const leads = ['a', 'b', 'c'].map(id => ({ id, leadId: id, name: `Participant ${id}`, owner: 'Owner', workshopId: id, workshop: `Workshop ${id}`, createdAt: '2026-12-01T00:00:00Z', deadline: '2026-12-02T00:00:00Z', contact: 'Pending', sla: 'Overdue', status: 'First call pending', closed: false, advice: [], missingNextAction: true }));
  const view = { tag: 'LP', username: 'sample', monitoring: { generatedAt: '2026-12-16T00:00:00Z', leads, statuses: [] }, tables: { Workshops: workshops, Registrations: leads.map(l => ({ Name: l.name, Workshop: l.workshop })), 'Call notes': leads.map(l => ({ Name: l.name, Owner: 'Owner', 'Lead ID': l.id, Type: 'Note', Message: `Activity ${l.id}` })) } };
  for (const section of ['Leads', 'Call notes', 'More records', 'Workshops']) {
    let stateIndex = 0;
    const modules: Record<string, unknown> = {
      react: { ...react, useState: (initial: unknown) => { const index = stateIndex++; return react.useState(index === 0 ? section : index === 3 ? ['a', 'b'] : initial); } },
      '@/lib/tag-call-report': { tagContactStats },
      './tag-dashboard.module.css': { __esModule: true, default: {} },
      './tag-dashboard-filters': { TagDashboardFilters: () => null },
    };
    const component = {} as { TagDashboard: typeof import('../components/tag-dashboard').TagDashboard };
    new Function('require', 'exports', compiled)((name: string) => name in modules ? modules[name] : require(name), component);
    const html = renderToString(createElement(component.TagDashboard, { view: view as unknown as Parameters<typeof component.TagDashboard>[0]['view'], busy: false, error: '', onRefresh: () => {}, onLogout: () => {} }));
    if (section === 'Workshops') {
      assert.match(html, /Workshop a/);
      assert.match(html, /Workshop b/);
      assert.doesNotMatch(html, /Workshop c/);
    } else {
      assert.match(html, /Participant a/);
      assert.match(html, /Participant b/);
      assert.doesNotMatch(html, /Participant c/);
    }
  }
});
