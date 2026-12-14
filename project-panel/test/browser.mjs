import {chromium} from 'playwright-core'

// Playwright creates a fresh profile. Edge still needs the system's own path
// variables to locate the Windows installation. The app keeps its test home.
const env={...process.env}
for(const k of ['HOME','USERPROFILE','LOCALAPPDATA']){
  if(env['BROWSER_'+k])env[k]=env['BROWSER_'+k]
}
export const launch=()=>chromium.launch({channel:'msedge',headless:true,timeout:12000,env})
