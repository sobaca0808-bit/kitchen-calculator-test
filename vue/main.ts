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
Object.assign(globalThis,{KitchenOpenDesk(entry:string){
  const host=document.createElement('div');document.body.append(host)
  const app=createApp(BureauTools,{entry,onClose:()=>{app.unmount();host.remove()}})
  app.mount(host)
}})
