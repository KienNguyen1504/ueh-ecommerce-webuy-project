import {boot} from './run.mjs';
import {writeFileSync} from 'node:fs';
const db=await boot();
const rows=async s=>(await db.query(s)).rows;
const data={
 tables:await rows("select relname as t,relrowsecurity as rls from pg_class where relnamespace='public'::regnamespace and relkind='r' order by 1"),
 cols:await rows("select table_name t,column_name c,coalesce(nullif(data_type,'USER-DEFINED'),udt_name) typ,is_nullable='YES' opt,column_default def from information_schema.columns where table_schema='public' order by 1,ordinal_position"),
 keys:await rows("select conrelid::regclass::text t,contype k,pg_get_constraintdef(oid) d,convalidated valid from pg_constraint where connamespace='public'::regnamespace order by 1,2,3"),
 api:await rows("select proname f,pg_get_function_arguments(oid) args,pg_get_function_result(oid) result,prosecdef definer,has_function_privilege('anon',oid,'EXECUTE') anon,has_function_privilege('authenticated',oid,'EXECUTE') auth,has_function_privilege('service_role',oid,'EXECUTE') svc from pg_proc p where pronamespace='public'::regnamespace and not exists(select from pg_depend where classid='pg_proc'::regclass and objid=p.oid and deptype='e') order by 1,2"),
 policies:await rows("select tablename t,policyname n,cmd from pg_policies where schemaname='public' order by 1,2")
};
for(const t of data.tables){
 t.n=(await rows('select count(*)::int n from "'+t.t+'"'))[0].n;
}
console.log(data.tables.map(t=>t.t+(t.rls?'':'!')).join(' '),data.cols.length,data.keys.filter(k=>!k.valid),data.api.length);
writeFileSync(process.argv[2],JSON.stringify(data,null,2));
await db.close();
