<script setup lang="ts">
import { useData } from 'vitepress'
import type { DocsThemeConfig } from '../versions'

const { theme } = useData<DocsThemeConfig>()
</script>

<template>
  <div v-if="theme.docsVersion.kind !== 'latest'" class="warning custom-block version-notice">
    <p v-if="theme.docsVersion.kind === 'dev'">
      This page describes the development version of LinTerm. Some features may not be included in the latest release.
    </p>
    <p v-else>This page describes LinTerm {{ theme.docsVersion.id }}, which is not the latest release.</p>
    <p v-if="theme.latestVersion">
      <a :href="theme.latestVersion.base" target="_self">Documentation for the latest release</a>
    </p>
  </div>
</template>
