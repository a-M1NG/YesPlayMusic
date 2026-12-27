<template>
  <div class="row" :class="{ failed: task.status === 'failed' }">
    <div class="art">
      <img
        v-if="task.picUrl"
        :src="task.picUrl | resizeImage(112)"
        loading="lazy"
        alt=""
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
      <div v-else class="status" :title="status">{{ status }}</div>
      <div
        v-if="!transfer"
        class="muted"
        :title="task.path || task.options.dir"
        >{{ description }}</div
      >
    </div>
    <div class="rate" :title="format">
      <template v-if="transfer">
        <b>{{ task.speed ? size(task.speed) + '/s' : label('downloading') }}</b>
        <div class="muted">{{ eta || format }}</div>
      </template>
      <template v-else-if="format">{{ format }}</template>
      <template v-else>{{ qualityName }}</template>
    </div>
    <div class="controls">
      <button
        v-for="action in actions"
        :key="action.name"
        :aria-label="label(action.name)"
        :title="label(action.name)"
        @click="action.run()"
      >
        <svg-icon :icon-class="action.icon" />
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

export default {
  name: 'DownloadRow',
  props: { task: { type: Object, required: true } },
  computed: {
    transfer() {
      return this.task.status === 'downloading';
    },
    file() {
      return ['done', 'exists'].includes(this.task.status);
    },
    subtitle() {
      return [
        this.task.artists.join(', '),
        this.task.album,
        this.transfer ? this.format : '',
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
      const reason =
        t.reason && ['skipped', 'failed', 'retrying'].includes(t.status)
          ? this.label(t.reason)
          : '';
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
      return t.batch.name || t.options.dir || this.label('defaultDir');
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
  grid-template-columns: 52px minmax(0, 1.35fr) minmax(0, 1fr) 156px 132px;
  align-items: center;
  column-gap: 20px;
  border-radius: 12px;
  box-sizing: border-box;
  height: 80px;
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
  height: 52px;
  border-radius: 8px;
  overflow: hidden;
  background: var(--color-secondary-bg);
  display: grid;
  place-items: center;
  img {
    width: 52px;
    height: 52px;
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
@media (max-width: 1100px) {
  .row {
    column-gap: 12px;
    grid-template-columns: 52px minmax(0, 1.25fr) minmax(0, 1fr) 140px 132px;
  }
}
</style>
