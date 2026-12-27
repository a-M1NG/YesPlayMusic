<template>
  <div
    class="row"
    :class="{ failed: task.status === 'failed', attention: showReason }"
  >
    <div class="art">
      <img
        v-if="task.picUrl && task.picUrl !== failedCover"
        :src="task.picUrl | resizeImage(112)"
        loading="lazy"
        alt=""
        @error="failedCover = task.picUrl"
      />
      <svg-icon v-else icon-class="download" />
      <button
        v-if="file"
        :title="label('play')"
        :aria-label="label('play')"
        @click="play"
        ><svg-icon icon-class="play"
      /></button>
    </div>
    <div class="track">
      <div class="name" :title="task.name">{{ task.name }}</div>
      <div class="muted" :title="subtitle">{{
        subtitle || task.batch.name
      }}</div>
    </div>
    <div class="detail">
      <div v-if="transfer" class="transfer">
        <span
          >{{ size(task.received)
          }}<template v-if="task.total">
            / {{ size(task.total) }}</template
          ></span
        >
        <strong v-if="task.total">{{ Math.floor(percent) }}%</strong>
      </div>
      <div v-if="transfer" class="line" :class="{ unknown: !task.total }">
        <div :style="{ width: task.total ? percent + '%' : '30%' }"></div>
      </div>
      <button
        v-else-if="needsDirectory"
        class="status choose-directory"
        @click="changeDirectory(task.id)"
      >
        {{ label('permission') }}
      </button>
      <div v-else class="status" :title="status">{{ status }}</div>
      <div
        v-if="!transfer && !(compact && showReason)"
        class="muted"
        :title="task.path ? displayDirectory(task.path) : directory"
        >{{ description }}</div
      >
    </div>
    <div v-if="!compact || !showReason" class="rate" :title="format">
      <template v-if="transfer">
        <b>{{ task.speed ? size(task.speed) + '/s' : label('downloading') }}</b>
        <div class="muted">{{ eta || format }}</div>
      </template>
      <template v-else-if="format">{{ format }}</template>
      <template v-else>{{ qualityName }}</template>
    </div>
    <div class="controls">
      <button
        v-for="action in inlineActions"
        :key="action.name"
        :aria-label="label(action.name)"
        :title="label(action.name)"
        @click="action.run()"
      >
        <svg-icon :icon-class="action.icon" />
      </button>
      <button
        v-if="moreActions.length"
        :aria-label="$t('artist.showMore')"
        aria-haspopup="true"
        @click="$emit('more', $event, task, moreActions)"
      >
        <svg-icon icon-class="more" />
      </button>
    </div>
  </div>
</template>

<script>
import {
  cancelTask,
  pauseTask,
  retryTask,
  prioritize,
  openDirectory,
  changeDirectory,
  repairTask,
} from '@/utils/downloadManager';
import { group } from '@/utils/downloadTasks';
import { meetsQuality } from '@/utils/downloadQuality';
import { bytesToSize } from '@/utils/common';
import { displayDirectory } from '@/utils/downloadPlatform';

export default {
  name: 'DownloadRow',
  props: {
    task: { type: Object, required: true },
    compact: { type: Boolean, default: false },
  },
  data() {
    return { failedCover: null };
  },
  computed: {
    transfer() {
      return this.task.status === 'downloading';
    },
    file() {
      return ['done', 'exists'].includes(this.task.status);
    },
    directory() {
      const dir = this.task.options.dir;
      return dir ? displayDirectory(dir) : this.label('defaultDir');
    },
    showReason() {
      return (
        !!this.task.reason &&
        ['skipped', 'failed', 'retrying'].includes(this.task.status)
      );
    },
    needsDirectory() {
      return (
        this.task.status === 'failed' &&
        this.task.reason === 'permission' &&
        !this.task.repair
      );
    },
    subtitle() {
      return [
        this.task.artists.join(', '),
        this.task.album,
        this.transfer || (this.compact && this.showReason) ? this.format : '',
      ]
        .filter(Boolean)
        .join(' · ');
    },
    percent() {
      return this.task.total
        ? Math.min(100, (this.task.received / this.task.total) * 100)
        : 0;
    },
    eta() {
      const { received, total, speed } = this.task;
      if (!speed || total <= received) return '';
      const seconds = Math.ceil((total - received) / speed);
      return this.$t('downloads.eta', {
        time:
          Math.floor(seconds / 60) +
          ':' +
          String(seconds % 60).padStart(2, '0'),
      });
    },
    qualityName() {
      const q = this.task.options.quality;
      return q === 'flac'
        ? 'FLAC'
        : q === '999000'
        ? 'Hi-Res'
        : Number(q) / 1000 + ' kbps';
    },
    format() {
      const info = this.task.info;
      if (!info?.type) return '';
      if (info.type === 'flac')
        return info.bits
          ? 'FLAC · ' + info.bits + ' bit / ' + info.sampleRate / 1000 + ' kHz'
          : 'FLAC';
      return (
        info.type.toUpperCase() +
        (info.br ? ' · ' + Math.round(info.br / 1000) + ' kbps' : '')
      );
    },
    status() {
      const t = this.task;
      const reason = this.showReason ? this.label(t.reason) : '';
      return [this.label(t.status), reason].filter(Boolean).join(' · ');
    },
    description() {
      const t = this.task;
      if (this.file) {
        const notes = t.warnings.map(w => this.label(w));
        if (!meetsQuality(t.info.quality, t.options.quality))
          notes.push(this.label('lower'));
        return [this.size(t.bytes), ...notes].join(' · ');
      }
      if (t.status === 'retrying')
        return this.$t('downloads.attempt', { count: t.attempts });
      if (t.status === 'paused' && t.received) return this.size(t.received);
      return t.batch.name || this.directory;
    },
    inlineActions() {
      if (!this.compact || this.actions.length <= 2) return this.actions;
      return this.actions.filter(action =>
        ['pause', 'play', 'resume', 'retry'].includes(action.name)
      );
    },
    moreActions() {
      if (this.actions === this.inlineActions) return [];
      return this.actions.filter(
        action => !this.inlineActions.includes(action)
      );
    },
    actions() {
      const t = this.task;
      const result = [];
      const action = (name, icon, fn) =>
        result.push({ name, icon, run: () => fn(t.id) });
      if (this.file) {
        if (t.warnings.length) action('repair', 'retry', repairTask);
        action('play', 'play', this.play);
        action('locate', 'folder', () => openDirectory(t));
      } else if (t.status !== 'stopping') {
        const state = group(t);
        if (t.reason === 'login')
          action('signIn', 'login', () =>
            this.$router.push({ name: 'loginAccount' })
          );
        if (['queued', 'details'].includes(t.status))
          action('first', 'arrow-up-alt', prioritize);
        if (
          ['queued', 'details', 'paused', 'failed'].includes(t.status) &&
          !t.repair
        )
          action('move', 'folder', changeDirectory);
        if (['active', 'queued'].includes(state))
          action('pause', 'pause', pauseTask);
        else if (state === 'paused') action('resume', 'play', retryTask);
        else action('retry', 'retry', retryTask);
        if (['active', 'queued', 'paused'].includes(state))
          action('cancel', 'x', cancelTask);
      }
      return result;
    },
  },
  methods: {
    displayDirectory,
    changeDirectory,
    size(value) {
      return value ? bytesToSize(Math.round(value)) : '0 B';
    },
    label(key) {
      return this.$t('downloads.' + key);
    },
    play() {
      this.$store.state.player.playDownload(this.task);
    },
  },
};
</script>
<style lang="scss" scoped>
.row {
  display: grid;
  grid-template-columns: 3.25rem minmax(0, 1.35fr) minmax(0, 1fr) 9.5rem 8.25rem;
  align-items: center;
  column-gap: clamp(0.625rem, 1.3vw, 1.25rem);
  border-radius: 12px;
  box-sizing: border-box;
  height: var(--download-row-height, 80px);
  padding: 0 12px;
  font-size: 14px;
  color: var(--color-text);
  transition: background 0.16s;
  &:hover,
  &:focus-within {
    background: var(--color-secondary-bg-for-transparent);
  }
}
.art {
  position: relative;
  height: 3.25rem;
  border-radius: 8px;
  overflow: hidden;
  background: var(--color-secondary-bg);
  display: grid;
  place-items: center;
  img {
    width: 3.25rem;
    height: 3.25rem;
    object-fit: cover;
  }
  .svg-icon {
    width: 18px;
    height: 18px;
  }
  button {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    color: white;
    background: rgba(0, 0, 0, 0.44);
    opacity: 0;
  }
  &:hover button,
  button:focus-visible {
    opacity: 1;
  }
}
.track,
.detail,
.rate,
.transfer span {
  min-width: 0;
}
.transfer span {
  line-height: 1.2;
  overflow-wrap: anywhere;
}
.name,
.muted,
.status,
.rate {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.name {
  font-size: 16px;
  font-weight: 600;
}
.muted {
  margin-top: 5px;
  font-size: 13px;
  opacity: 0.58;
}
.status {
  font-weight: 500;
  opacity: 0.84;
}
.failed .status {
  color: #d54b48;
  opacity: 1;
}
[data-theme='dark'] .failed .status {
  color: #ff8880;
}
.rate {
  text-align: right;
  white-space: normal;
  overflow-wrap: anywhere;
  opacity: 0.72;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.transfer {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  font-size: 13px;
}
.line {
  height: 4px;
  border-radius: 4px;
  overflow: hidden;
  background: var(--color-secondary-bg);
  margin-top: 8px;
  div {
    height: 100%;
    background: var(--color-primary);
    transition: width 0.2s;
  }
  &.unknown div {
    animation: indeterminate 1s ease-in-out alternate infinite;
  }
}
@keyframes indeterminate {
  to {
    transform: translateX(235%);
  }
}
.controls {
  display: flex;
  justify-content: flex-end;
  gap: 2px;
  button {
    color: var(--color-text);
    opacity: 0.68;
    display: grid;
    place-items: center;
    width: 31px;
    height: 32px;
    border-radius: 8px;
    &:hover,
    &:focus-visible {
      background: var(--color-primary-bg);
      color: var(--color-primary);
      opacity: 1;
    }
    &:active {
      transform: scale(0.94);
    }
  }
  .svg-icon {
    width: 15px;
    height: 15px;
  }
}
@media (pointer: coarse) {
  .row {
    grid-template-columns: 3.25rem minmax(0, 1.35fr) minmax(0, 1fr) 8rem 11.375rem;
  }
  .controls button {
    width: 2.75rem;
    height: 2.75rem;
  }
  .art:hover button:not(:focus-visible) {
    opacity: 0;
  }
  .controls button:hover:not(:focus-visible) {
    color: var(--color-text);
    background: none;
  }
}

html[data-layout='compact'] .row {
  grid-template-columns: 2.75rem minmax(0, 1fr) 5.75rem;
  grid-template-rows: 3rem minmax(0, 1fr);
  grid-template-areas:
    'art track controls'
    'detail detail rate';
  gap: 0.375rem 0.625rem;
  padding: 0.625rem 0.25rem;
  font-size: 0.875rem;
  border-radius: 0;
  border-bottom: 1px solid var(--color-secondary-bg);
  .art {
    grid-area: art;
    height: 2.75rem;
    img {
      width: 2.75rem;
      height: 2.75rem;
    }
  }
  .track {
    grid-area: track;
  }
  .name {
    font-size: var(--font-body);
  }
  .muted {
    margin-top: 0.125rem;
    font-size: 0.8125rem;
  }
  .controls {
    grid-area: controls;
    gap: 0.25rem;
    button {
      width: 2.75rem;
      height: 2.75rem;
    }
    .svg-icon {
      width: 1.0625rem;
      height: 1.0625rem;
    }
  }
  .detail {
    grid-area: detail;
  }
  .rate {
    grid-area: rate;
    font-size: 0.75rem;
    white-space: normal;
    overflow-wrap: anywhere;
    line-height: 1.2;
    max-height: 3.6em;
    .muted {
      font-size: inherit;
    }
  }
  .transfer {
    font-size: 0.8125rem;
  }
  .line {
    margin-top: 0.375rem;
  }
  &.attention .detail {
    grid-column: 1/-1;
  }
  &.attention .status {
    white-space: normal;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
}
.failed .choose-directory.status {
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
  font-size: inherit;
  text-align: left;
  padding: 0;
  min-height: 2.75rem;
  color: var(--color-text);
  text-decoration: underline;
  text-decoration-color: var(--color-primary);
  text-underline-offset: 0.18em;
  opacity: 1;
}
</style>
