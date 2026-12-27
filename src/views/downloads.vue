<template>
  <section
    class="downloads"
    :class="{ 'with-overview': queue.remaining || counts.paused }"
    :style="{ '--download-row-height': height + 'px' }"
  >
    <header>
      <h1>{{ label('title') }}</h1>
      <div class="actions">
        <ButtonTwoTone
          v-if="counts.paused"
          icon-class="play"
          :icon-button="isCompact"
          :horizontal-padding="isCompact ? 0 : 16"
          :aria-label="label('resumeAll')"
          :title="label('resumeAll')"
          @click.native="resumeAll"
          ><span v-if="!isCompact">{{
            label('resumeAll')
          }}</span></ButtonTwoTone
        >
        <ButtonTwoTone
          v-if="queue.remaining"
          icon-class="pause"
          :icon-button="isCompact"
          :horizontal-padding="isCompact ? 0 : 16"
          :aria-label="label('pauseAll')"
          :title="label('pauseAll')"
          @click.native="pauseAll"
          ><span v-if="!isCompact">{{ label('pauseAll') }}</span></ButtonTwoTone
        >
        <ButtonTwoTone
          color="grey"
          icon-class="folder"
          :icon-button="isCompact"
          :horizontal-padding="isCompact ? 0 : 16"
          :aria-label="label('open')"
          :title="label('open')"
          @click.native="openDirectory()"
          ><span v-if="!isCompact">{{ label('open') }}</span></ButtonTwoTone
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
      <p v-if="queue.loaded">{{
        label(touchControls ? 'mobileEmptyHint' : 'emptyHint')
      }}</p>
    </div>
    <template v-else>
      <div class="toolbar">
        <div v-show="!isCompact || !searchOpen" class="tabs">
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
        <label v-show="!isCompact || searchOpen" class="search"
          ><svg-icon icon-class="search" /><input
            ref="query"
            v-model.trim="search"
            type="search"
            :placeholder="label('search')"
            :aria-label="label('search')"
        /></label>
        <button
          v-if="isCompact"
          class="tool"
          :aria-label="label('search')"
          :aria-expanded="searchOpen"
          @click="toggleSearch"
        >
          <svg-icon :icon-class="searchOpen ? 'x' : 'search'" />
        </button>
        <button
          v-if="isCompact && (canClear || counts.queued)"
          class="tool"
          :aria-label="$t('artist.showMore')"
          aria-haspopup="true"
          @click="$refs.clear.openMenu($event)"
        >
          <svg-icon icon-class="more" />
        </button>
      </div>
      <div v-if="!isCompact" class="subhead">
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
          v-if="isCompact && counts.failed"
          class="item"
          @click="retryFailed"
          >{{ label('retryFailed') }}</div
        >
        <div
          v-if="isCompact && counts.queued"
          class="item"
          @click="cancelQueued"
          >{{ label('cancelQueued') }}</div
        >
        <hr v-if="isCompact && canClear && (counts.failed || counts.queued)" />
        <div
          v-for="status in clearable"
          :key="status"
          class="item"
          @click="clearRecords(status)"
          >{{ $t('downloads.clearGroup', { group: label(status) }) }}</div
        >
        <hr v-if="canClear" />
        <div v-if="canClear" class="item" @click="clearRecords('all')">{{
          label('clearAll')
        }}</div>
        <div v-if="canClear" class="hint">{{ label('recordsOnly') }}</div>
      </ContextMenu>
      <!-- 菜单放在虚拟列表的位移容器外，保持相对视口定位。 -->
      <ContextMenu ref="rowMenu">
        <template v-if="menuTask">
          <div class="hint">{{ menuTask.name }}</div>
          <div
            v-for="action in menuActions"
            :key="action.name"
            class="item"
            @click="action.run()"
          >
            <svg-icon :icon-class="action.icon" />
            {{ label(action.name) }}
          </div>
        </template>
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
          <DownloadRow
            v-for="task in visible"
            :key="task.id"
            :task="task"
            :compact="isCompact"
            @more="openRowMenu"
          />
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
import { isNativePlatform } from '@/utils/platform';
import viewport from '@/mixins/viewport';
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
  mixins: [viewport],
  data() {
    return {
      queue: downloads,
      filter: 'all',
      search: '',
      searchOpen: false,
      menuTask: null,
      menuActions: [],
      first: 0,
      count: 20,
    };
  },
  computed: {
    touchControls() {
      return isNativePlatform || this.coarsePointer;
    },
    // 同一份行高用于 CSS、占位高度和可见区计算，旋转后保持首个可见任务。
    height() {
      return this.isCompact
        ? Math.round(this.rootFontSize * 7.5)
        : Math.max(80, Math.round(this.rootFontSize * 5));
    },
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
    isCompact(compact) {
      if (compact && this.search) this.searchOpen = true;
      if (!compact) this.searchOpen = false;
    },
    'menuTask.status'(status, previous) {
      if (previous && status !== previous && this.$refs.rowMenu?.showMenu)
        this.$refs.rowMenu.closeMenu();
    },
    height(current) {
      if (!this.main) return;
      // layoutchange 派发前根布局属性已经改变，使用上次滚动记录的位置。
      const list = this.$refs.list;
      const offset = this.scrollAnchor;
      this.$nextTick(() => {
        if (offset > 0 && list && this.$refs.list === list) {
          this.main.scrollTop +=
            list.getBoundingClientRect().top + offset * current;
        }
        this.onScroll();
      });
    },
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
    for (const menu of [this.$refs.rowMenu, this.$refs.clear]) {
      if (menu?.showMenu) menu.closeMenu();
    }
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
    toggleSearch() {
      this.searchOpen = !this.searchOpen;
      if (this.searchOpen) this.$nextTick(() => this.$refs.query?.focus());
      else this.search = '';
    },
    openRowMenu(event, task, actions) {
      this.menuTask = task;
      this.menuActions = actions;
      this.$refs.rowMenu.openMenu(event);
    },
    closeMenu() {
      this.menuTask = null;
      this.menuActions = [];
    },
    label(key) {
      return this.$t('downloads.' + key);
    },
    size(value) {
      return bytesToSize(Math.round(value));
    },
    resetScroll() {
      this.main.scrollTop = 0;
      this.first = 0;
      this.scrollAnchor = 0;
      this.onScroll();
    },
    onScroll(event) {
      if (event?.type === 'scroll') this.rememberScroll = true;
      if (this.frame) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = null;
        const list = this.$refs.list;
        if (!list) return;
        const offset = -list.getBoundingClientRect().top / this.height;
        if (this.rememberScroll) {
          this.scrollAnchor = Math.max(0, offset);
          this.rememberScroll = false;
        }
        this.first = Math.max(0, Math.floor(offset) - 5);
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
  overflow-anchor: none;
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
  overflow-wrap: anywhere;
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

html[data-layout='compact'] .downloads {
  padding: 0 0 1rem;
  header {
    gap: 0.75rem;
  }
  h1 {
    font-size: var(--font-display);
  }
  .actions {
    margin-left: auto;
    gap: 0.5rem;
    button {
      margin: 0;
      min-height: 2.75rem;
      min-width: 2.75rem;
      font-size: 0.875rem;
    }
  }
  .overview {
    margin-top: 1rem;
  }
  .overview-label {
    font-size: 0.8125rem;
    gap: 0.25rem 0.75rem;
    flex-wrap: wrap;
  }
  .toolbar {
    margin-top: 0.625rem;
    flex-wrap: nowrap;
    gap: 0.125rem;
    margin-bottom: 0.375rem;
  }
  .tool {
    display: grid;
    place-items: center;
    width: 2.75rem;
    height: 2.75rem;
    flex-shrink: 0;
    border-radius: var(--radius-md);
    color: var(--color-text);
    .svg-icon {
      width: 1.125rem;
      height: 1.125rem;
    }
    &:active {
      background: var(--color-secondary-bg);
    }
  }
  // 主内容位于固定导航和小播放器下方。横屏时为上下两端都留出空间。
  ::v-deep .menu {
    top: calc(var(--nav-height) + var(--safe-top) + 0.25rem) !important;
    left: auto !important;
    right: calc(var(--safe-right) + var(--gutter));
    max-height: calc(
      var(--app-height, 100vh) - var(--safe-top) - var(--safe-bottom) -
        var(--nav-height) - var(--tabbar-height) - var(--player-height) - 1rem
    );
  }
  .tabs {
    flex: 1 1 30rem;
    flex-wrap: nowrap;
    min-width: 0;
    gap: 0.125rem;
    overflow-x: auto;
    scrollbar-width: none;
    -webkit-mask-image: linear-gradient(to left, transparent, black 0.75rem);
    &::after {
      content: '';
      flex: 0 0 0.75rem;
    }
    &::-webkit-scrollbar {
      display: none;
    }
    button {
      flex: 0 0 auto;
      padding: 0.5rem 0.75rem;
      font-size: 0.9375rem;
    }
  }
  .search {
    flex: 1 1 13rem;
    min-width: 0;
    height: 2.75rem;
    input {
      font-size: var(--font-body);
    }
  }
  .empty {
    margin: var(--section-space) 0;
    font-size: var(--font-body);
  }
}

html[data-device='phone'][data-orientation='landscape'] .downloads {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: center;
  column-gap: 1.5rem;
  > * {
    grid-column: 1/-1;
  }
  > header {
    grid-column: 1/-1;
    grid-row: 1;
    gap: 0.375rem;
  }
  &.with-overview > header {
    grid-column: 1;
  }
  .overview {
    grid-column: 2;
    grid-row: 1;
    margin-top: 0;
  }
  h1 {
    font-size: var(--font-section);
  }
  .overview-label {
    gap: 0.25rem 0.5rem;
  }
  > .context-menu {
    height: 0;
  }
}
@media (pointer: coarse) {
  button {
    min-height: 2.75rem;
  }
  .actions button {
    min-width: 2.75rem;
  }
  .actions button:hover,
  .tabs button:hover,
  .subhead button:hover {
    transform: none;
  }
}
</style>
