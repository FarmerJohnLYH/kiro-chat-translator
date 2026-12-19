const fs=require('node:fs'),{plan,apply}=require('../../src/integration');
(async()=>{
 for(const name of fs.readdirSync('/tmp/addons')){
   const dir='/tmp/addons/'+name, pkg=require(dir+'/package.json');
   const id=pkg.publisher+'.'+pkg.name;
   try {
     const changes=await plan(dir,id,'/tmp/dev/extension');
     await apply(changes);
     console.log('adapted',id,pkg.version,changes.length);
   } catch(e){console.log('NOT adapted',id,e.message);}
 }
})();
