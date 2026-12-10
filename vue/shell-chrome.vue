<script setup lang="ts">
import { shell, home, show, selectMode, settings, leaveSettings, diagnostics, showAlert } from './shell-state';
function connections(){return (globalThis as any).KitchenBureauDesk?.integrations?.list()||[]}
function exportTxt(){(globalThis as any).KitchenBureauDesk.exportTxt()}
function desk(entry:string){(globalThis as any).KitchenOpenDesk(entry)}
const integrated = !!document.documentElement.dataset.system;
const modes = [{id:'home',name:'Для дома'},{id:'chef',name:integrated?'Профессионал':'Для повара'},{id:'business',name:'Для бизнеса'}] as const;
const homeIcons = {recipes:'M2 4q5-2 10 1 5-3 10-1v15q-5-2-10 1-5-3-10-1V4Zm10 1v15',prep:'m2 8 10-5 10 5-10 5L2 8Zm0 5 10 5 10-5M2 17l10 5 10-5',products:'M3 9h18l-2 12H5L3 9Zm3 0 4-7m8 7-4-7M9 12v5m6-5v5'};
const libraryLinks = [
  {id:'recipes', name:'Мои рецепты', action:'Открыть библиотеку', mode:'chef'},
  {id:'prep', name:'Полуфабрикаты', action:'Рецептуры и выход', mode:'chef'},
  {id:'products', name:'Продукты', action:'Единицы и закупочные цены', mode:'business'}
] as const;
async function openLibrary(link:typeof libraryLinks[number]){
  if((await selectMode(link.id==='products' && integrated?'chef':link.mode))!==false)show(link.id);
}
</script>
<template>
  <header class="sintez-header">
    <div class="sintez-wordmark unified-brand" aria-label="СИНТЕЗ МЕРЫ"><img :src="'icons/bureau.webp'" alt="Фирменный логотип СИНТЕЗ МЕРЫ" width="76" height="76"><span><small>СИНТЕЗ МЕРЫ</small>Кухонное бюро</span></div>
    <nav class="bureau-modes" aria-label="Режим работы"><button v-for="item in modes" :data-sintez-mode="item.id" :key="item.id" :aria-pressed="shell.screen==='workspace' && shell.mode===item.id" @click.stop="selectMode(item.id)">{{item.name}}</button></nav>
    <button type="button" class="bureau-help" data-info="help" aria-label="Справка">?</button>
    <button id="sintez-home-button" class="review-home green-action" data-sintez-home type="button" @click.stop="home"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 10.7 4a2 2 0 0 1 2.6 0l7.7 6.5M5 9v10a2 2 0 0 0 2 2h3v-5a2 2 0 1 1 4 0v5h3a2 2 0 0 0 2-2V9"/></svg>Главная</button>
    <button class="sintez-settings-access" data-sintez-route="settings" type="button" aria-label="Настройки" title="Настройки" @click.stop="settings"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m10 3-1 3-3 1-2 3 2 2v3l2 2 3-1 2 2 3-1 1-3 3-1v-4l-3-1-1-3-3-1-2 2Z"/><circle cx="12" cy="11" r="3"/></svg><span>Настройки</span><i id="sintez-settings-error" aria-hidden="true" :hidden="!shell.alert"/></button>
  </header>
  <section id="sintez-alert" class="sintez-alert" role="alert" :hidden="!shell.alert"><p id="sintez-alert-text">{{ shell.alert }}</p><button id="sintez-alert-action" type="button" @click.stop="showAlert">Подробнее</button></section>
  <p id="sintez-status" class="sintez-status" role="status" aria-live="polite">{{ shell.notice }}</p>
  <main id="sintez-home" :hidden="shell.screen === 'settings'">
    <div class="sintez-intro"><img class="bureau-hero-photo" :src="'assets/unified-kitchen.webp'" alt=""><h1 tabindex="-1">Рабочий стол</h1><div class="bureau-shortcuts"><button @click="desk('Конвертер')">Профессиональный конвертер</button><button @click="desk('Меню')">Электронное меню</button></div></div>
    <div class="sintez-ruler" aria-hidden="true"/>

    <div class="bureau-library-links"><button v-for="link in libraryLinks" :key="link.id" @click="openLibrary(link)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path :d="homeIcons[link.id]"/></svg><strong>{{link.name}}</strong><small>{{link.action}} →</small></button></div>
    <button class="sintez-resume" id="sintez-resume" data-sintez-resume type="button" hidden>Продолжить открытую работу <span aria-hidden="true">→</span></button>
  </main>
  <section id="sintez-settings" aria-labelledby="sintez-settings-title" :hidden="shell.screen !== 'settings'">
    <button class="sintez-back" data-sintez-home data-settings-back type="button" @click.stop="leaveSettings">← Назад</button><h1 id="sintez-settings-title" tabindex="-1">Настройки</h1><p class="sintez-lead">Оформление, резервные копии и приложение.</p>
    <div class="sintez-settings-grid">
      <p class="classic-theme-label">Тема рабочего пространства</p>
      <fieldset class="sintez-setting"><legend>Оформление приложения</legend></fieldset>
      <section id="settings-backup" class="sintez-setting sintez-setting-wide"><h2>Резервные копии</h2><p>Сохраните библиотеку вместе с фотографиями в JSON. Перед импортом откроется проверка изменений.</p><div class="sintez-setting-actions"/><button @click="exportTxt">Скачать читаемый отчёт TXT</button></section>
      <section class="sintez-setting"><h2>Знакомство с приложением</h2><p>Утверждённая презентация «СИНТЕЗ МЕРЫ».</p><button id="sintez-presentation-replay" type="button">Посмотреть презентацию снова</button><p id="sintez-presentation-status" role="status"/></section>
      <section class="sintez-setting"><h2>Подключения</h2><p v-if="!connections().length">Автономная работа. Внешние модули не подключены.</p><p v-for="m in connections()" :key="m.id">{{m.id}} · {{m.version}} · {{m.online?'на связи':'отключён'}}</p></section>
      <section class="sintez-setting" id="sintez-pwa-settings"><h2>Приложение и обновления</h2><p>Установка, работа без интернета и безопасное обновление.</p></section>
      <section class="sintez-setting sintez-setting-wide"><div><h2>Сохранение данных</h2><p>Проверка хранилища и доступ к существующим средствам восстановления.</p></div><button data-sintez-diagnostics type="button" @click.stop="diagnostics">Проверить хранилище</button></section>
    </div>
  </section>
</template>
