import { createApp } from 'vue';
import App from './App.vue';
import './style.css';
createApp(App).mount('#app');
if (location.pathname !== '/business/' && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
