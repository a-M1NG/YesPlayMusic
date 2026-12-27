<template>
  <section class="downloads">
    <header>
      <h1>{{ label('title') }}</h1>
      <div class="actions">
        <ButtonTwoTone
          v-if="counts.paused"
          icon-class="play"
          @click.native="resumeAll"
          >{{ label('resumeAll') }}</ButtonTwoTone
        >
        <ButtonTwoTone
          v-if="queue.remaining"
          icon-class="pause"
          @click.native="pauseAll"
          >{{ label('pauseAll') }}</ButtonTwoTone
        >
        <ButtonTwoTone
          color="grey"
          icon-class="folder"
          @click.native="openDirectory()"
          >{{ label('open') }}</ButtonTwoTone
        >
        <ButtonTwoTone
          color="grey"
          icon-class="settings"
          icon-button
          :horizontal-padding="0"
          :title="label('preferences')"
          :aria-label="label('preferences')"
          @click.native="
            $router.push({ name: 'settings', query: { section: 'downloads' } })
          "
        />
      </div>
    </header>
    <p v-if="queue.storageError" role="alert">{{ label('storage') }}</p>
    <div v-if="queue.remaining || counts.paused" class="overview">
      <div class="overview-label">
        <span>{{
          $t('downloads.summary', {
            total: queue.total,
            remaining: queue.remaining + counts.paused,
          })
        }}</span>
        <span v-if="queue.speed">{{ size(queue.speed) }}/s</span>
        <b>{{ Math.floor(queue.progress) }}%</b>
      </div>
      <div class="bar"
        ><div :style="{ width: queue.progress + '%' }"></div
      ></div>
    </div>
    <div v-if="!queue.loaded || !counts.all" class="empty">
      <svg-icon icon-class="download" />
      <h2>{{ label(queue.loaded ? 'empty' : 'loading') }}</h2>
      <p v-if="queue.loaded">{{ label('emptyHint') }}</p>
    </div>
    <template v-else>
      <div class="toolbar">
        <div class="tabs">
          <button
            v-for="key in tabs"
            :key="key"
            :aria-pressed="filter === key"
            :class="{ current: filter === key }"
            @click="filter = key"
          >
            {{ label(key) }} <small>{{ counts[key] }}</small>
          </button>
        </div>
        <label class="search"
          ><svg-icon icon-class="search" /><input
            v-model.trim="search"
            type="search"
            :placeholder="label('search')"
            :aria-label="label('search')"
        /></label>
      </div>
      <div class="subhead">
        <span>{{ $t('downloads.results', { count: filtered.length }) }}</span>
        <button v-if="counts.failed" @click="retryFailed">{{
          label('retryFailed')
        }}</button>
        <button v-if="counts.queued" @click="cancelQueued">{{
          label('cancelQueued')
        }}</button>
        <button
          v-if="canClear"
          :title="label('recordsOnly')"
          @click="$refs.clear.openMenu($event)"
          >{{ label('clear') }} <svg-icon icon-class="dropdown"
        /></button>
      </div>
      <ContextMenu ref="clear">
        <div
          v-for="status in clearable"
          :key="status"
          class="item"
          @click="clearRecords(status)"
          >{{ $t('downloads.clearGroup', { group: label(status) }) }}</div
        >
        <hr />
        <div class="item" @click="clearRecords('all')">{{
          label('clearAll')
        }}</div>
        <div class="hint">{{ label('recordsOnly') }}</div>
      </ContextMenu>
      <div v-if="!filtered.length" class="empty">{{ label('noResults') }}</div>
      <div
        ref="list"
        class="list"
        :style="{ height: filtered.length * height + 'px' }"
      >
        <div
          class="visible"
          :style="{ transform: 'translateY(' + first * height + 'px)' }"
        >
          <DownloadRow v-for="task in visible" :key="task.id" :task="task" />
        </div>
      </div>
    </template>
  </section>
</template>

<script>
import {
  downloads,
  pauseAll,
  resumeAll,
  retryFailed,
  openDirectory,
  clearRecords,
  cancelQueued,
} from '@/utils/downloadManager';
import { terminal, group } from '@/utils/downloadTasks';
import { bytesToSize } from '@/utils/common';
import ButtonTwoTone from '@/components/ButtonTwoTone.vue';
import ContextMenu from '@/components/ContextMenu.vue';
import DownloadRow from '@/components/DownloadRow.vue';

const tabs = [
  'all',
  'active',
  'queued',
  'paused',
  'done',
  'exists',
  'skipped',
  'failed',
  'cancelled',
];
export default {
  name: 'Downloads',
  components: { ButtonTwoTone, ContextMenu, DownloadRow },
  data() {
    return {
      queue: downloads,
      filter: 'all',
      search: '',
      height: 80,
      first: 0,
      count: 20,
    };
  },
  computed: {
    counts() {
      const counts = {};
      tabs.forEach(k => (counts[k] = 0));
      counts.all = this.queue.tasks.length;
      this.queue.tasks.forEach(t => counts[group(t)]++);
      return counts;
    },
    tabs() {
      return tabs.filter(
        k =>
          this.counts[k] ||
          k === this.filter ||
          ['all', 'active', 'done'].includes(k)
      );
    },
    clearable() {
      return terminal.filter(k => this.counts[k]);
    },
    canClear() {
      return this.clearable.length > 0;
    },
    filtered() {
      const needle = this.search.toLowerCase();
      const active = [],
        waiting = [],
        finished = [];
      for (const t of this.queue.tasks) {
        const status = group(t);
        if (this.filter !== 'all' && status !== this.filter) continue;
        if (
          needle &&
          ![t.name, ...t.artists, t.album, t.batch.name]
            .join(' ')
            .toLowerCase()
            .includes(needle)
        )
          continue;
        if (status === 'active') active.push(t);
        else if (terminal.includes(status)) finished.push(t);
        else waiting.push(t);
      }
      return [...active, ...waiting, ...finished];
    },
    visible() {
      return this.filtered.slice(this.first, this.first + this.count);
    },
  },
  watch: {
    search: 'resetScroll',
    filter: 'resetScroll',
    'filtered.length'() {
      this.$nextTick(this.onScroll);
    },
  },
  mounted() {
    this.main = this.$el.closest('main');
    this.main.addEventListener('scroll', this.onScroll, { passive: true });
    window.addEventListener('resize', this.onScroll);
    this.resetScroll();
  },
  beforeDestroy() {
    this.main.removeEventListener('scroll', this.onScroll);
    window.removeEventListener('resize', this.onScroll);
    cancelAnimationFrame(this.frame);
  },
  methods: {
    pauseAll,
    resumeAll,
    openDirectory,
    clearRecords,
    retryFailed,
    cancelQueued,
    label(key) {
      return this.$t('downloads.' + key);
    },
    size(value) {
      return bytesToSize(Math.round(value));
    },
    resetScroll() {
      this.main.scrollTop = 0;
      this.first = 0;
      this.onScroll();
    },
    onScroll() {
      if (this.frame) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = null;
        const list = this.$refs.list;
        if (!list) return;
        this.first = Math.max(
          0,
          Math.floor(-list.getBoundingClientRect().top / this.height) - 5
        );
        this.count = Math.ceil(this.main.clientHeight / this.height) + 12;
      });
    },
  },
};
</script>

<style lang="scss" scoped>
.downloads {
  color: var(--color-text);
  padding: 32px 0 48px;
  font-variant-numeric: tabular-nums;
}
header,
.toolbar,
.actions,
.overview-label,
.subhead,
.tabs,
.search {
  display: flex;
  align-items: center;
}
header,
.toolbar {
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
h1 {
  font-size: 42px;
  margin: 0;
}
.actions {
  flex-wrap: wrap;
  row-gap: 8px;
  button {
    font-size: 15px;
  }
  button:last-child {
    margin-right: 0;
  }
}
.overview {
  margin-top: 26px;
}
.overview-label {
  font-size: 14px;
  gap: 16px;
  margin-bottom: 10px;
  span {
    opacity: 0.68;
  }
  span:first-child {
    margin-right: auto;
  }
}
.bar {
  height: 6px;
  background: var(--color-secondary-bg);
  border-radius: 6px;
  overflow: hidden;
  div {
    height: 100%;
    background: var(--color-primary-gradient);
    border-radius: inherit;
    transition: width 0.25s;
  }
}
.toolbar {
  margin-top: 32px;
}
.tabs {
  flex-wrap: wrap;
  gap: 6px;
}
.tabs button,
.subhead button {
  padding: 8px 12px;
  border-radius: 8px;
  font-weight: 600;
  font-size: 16px;
  opacity: 0.66;
  color: inherit;
  &:hover,
  &.current,
  &:focus-visible {
    opacity: 1;
    background: var(--color-secondary-bg);
  }
  &:active {
    transform: scale(0.96);
  }
  small {
    margin-left: 3px;
    font-weight: 500;
    opacity: 0.72;
  }
}
.search {
  width: 196px;
  border-radius: 8px;
  background: var(--color-secondary-bg);
  height: 34px;
  padding: 0 10px;
  box-sizing: border-box;
  .svg-icon {
    width: 14px;
    height: 14px;
    opacity: 0.42;
  }
  input {
    width: 100%;
    min-width: 0;
    margin-left: 6px;
    font-size: 14px;
    font-weight: 500;
    color: inherit;
    border: 0;
    background: transparent;
  }
  &:focus-within {
    box-shadow: inset 0 0 0 1px var(--color-primary);
  }
}
.subhead {
  margin: 18px 0 8px;
  min-height: 34px;
  padding: 0 2px;
  span {
    opacity: 0.56;
    font-size: 14px;
    margin-right: auto;
    padding-left: 10px;
  }
  button {
    font-size: 14px;
    font-weight: 500;
  }
  .svg-icon {
    width: 11px;
    height: 11px;
    vertical-align: middle;
    margin-left: 3px;
  }
}
.list {
  position: relative;
}
.visible {
  position: absolute;
  inset: 0 0 auto;
}
.hint {
  font-size: 12px;
  opacity: 0.6;
  padding: 8px 12px;
  max-width: 180px;
}
.empty {
  text-align: center;
  margin: 12vh 0;
  font-size: 15px;
  h2 {
    font-size: 22px;
    margin: 18px 0 8px;
  }
  p {
    opacity: 0.6;
    line-height: 1.7;
    margin: 0;
  }
  .svg-icon {
    color: var(--color-primary);
    background: var(--color-primary-bg);
    border-radius: 20px;
    width: 36px;
    height: 36px;
    padding: 18px;
  }
}
</style>
