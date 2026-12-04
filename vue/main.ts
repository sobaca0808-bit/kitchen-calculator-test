import {runtime, lazyViewer} from './lazy-photo'
import { version } from 'vue'
import { KitchenVueLibrary } from './library'
import { editors } from './editors'
import { services } from './services'
import { installShell } from './shell'

Object.assign(globalThis, {
  KitchenVuePhotoRuntime: runtime,
  KitchenPhotoViewer: lazyViewer,
  KitchenVueLibrary,
  KitchenVueEditors: editors,
  KitchenVueServices: services,
  KitchenVueVersion: version,
})
installShell()

import {createApp} from 'vue'
import BureauTools from './BureauTools.vue'
let deskHost:HTMLDivElement|null=null
Object.assign(globalThis,{KitchenOpenDesk(entry:string){
  if(deskHost?.isConnected)return
  const trigger=document.activeElement as HTMLElement|null
  const host=document.createElement('div');host.className='bureau-dialog-host';document.body.append(host)
  deskHost=host
  const app=createApp(BureauTools,{entry,onClose:()=>{
    if(deskHost!==host)return
    deskHost=null;app.unmount();host.remove()
    if(trigger?.isConnected)trigger.focus({preventScroll:true})
  }})
  app.mount(host)
}})

import './bureau-workspace.css'

import './bureau-emerald.css'
