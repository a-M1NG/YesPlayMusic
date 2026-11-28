<template>
  <div class="api-setup">
    <div class="panel">
      <h1 class="title">{{ $t('setup.title') }}</h1>
      <p class="description">{{ $t('setup.description') }}</p>
      <input
        v-model="address"
        class="address-input"
        type="url"
        inputmode="url"
        autocapitalize="off"
        autocomplete="off"
        spellcheck="false"
        :placeholder="$t('setup.placeholder')"
      />
      <button class="connect-button" :disabled="checking" @click="submit">
        {{ checking ? $t('setup.checking') : $t('setup.connect') }}
      </button>
      <div v-if="message" class="message" :class="{ ok: ok, error: !ok }">
        {{ message }}
      </div>
      <button v-if="failed" class="enter-anyway" @click="enterAnyway">
        {{ $t('setup.enterAnyway') }}
      </button>
      <p class="help">{{ $t('setup.help') }}</p>
    </div>
  </div>
</template>

<script>
import locale from '@/locale';

export default {
  name: 'ApiSetup',
  data() {
    return {
      address: 'http://',
      checking: false,
      failed: false,
      ok: false,
      message: '',
    };
  },
  methods: {
    /** 补全协议并去掉末尾斜杠，兼容用户只填 IP 与端口的情况 */
    normalize(value) {
      let url = String(value || '').trim();
      if (!url) return '';
      if (!/^https?:\/\//i.test(url)) url = 'http://' + url;
      return url.replace(/\/+$/, '');
    },
    async submit() {
      const url = this.normalize(this.address);
      if (!url || url === 'http://' || url === 'https://') {
        this.ok = false;
        this.failed = false;
        this.message = locale.t('setup.failed');
        return;
      }
      this.checking = true;
      this.message = '';
      this.failed = false;
      try {
        const response = await fetch(url + '/personalized?limit=1', {
          method: 'GET',
        });
        const data = await response.json();
        if (!data || data.code !== 200) throw new Error('bad response');
        this.ok = true;
        this.message = locale.t('setup.success');
      } catch (error) {
        this.ok = false;
        this.failed = true;
        this.message = locale.t('setup.failed');
      } finally {
        this.checking = false;
      }
      if (this.ok) this.saveAndEnter(url);
    },
    /** 检测失败时仍允许保存，用户可以在设置页继续修改 */
    enterAnyway() {
      const url = this.normalize(this.address);
      if (!url || url === 'http://') return;
      this.saveAndEnter(url);
    },
    saveAndEnter(url) {
      this.$store.commit('updateSettings', { key: 'apiBaseUrl', value: url });
      this.$emit('done');
    },
  },
};
</script>

<style lang="scss" scoped>
.api-setup {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 400;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: calc(var(--safe-top) + 1rem) calc(var(--safe-right) + 1rem)
    calc(var(--safe-bottom) + 1rem) calc(var(--safe-left) + 1rem);
  background: var(--color-body-bg);
  color: var(--color-text);
  overflow-y: auto;
}

.panel {
  width: min(32rem, 100%);
  display: flex;
  flex-direction: column;
  gap: clamp(0.75rem, 2vw, 1rem);
}

.title {
  font-size: var(--font-section);
  font-weight: 700;
}

.description {
  font-size: var(--font-body);
  opacity: 0.68;
  line-height: 1.6;
}

.address-input {
  width: 100%;
  box-sizing: border-box;
  min-height: 2.75rem;
  padding: 0 0.75rem;
  border: 1px solid rgba(128, 128, 128, 0.28);
  border-radius: var(--radius-md);
  background: var(--color-secondary-bg);
  color: var(--color-text);
  font-size: var(--font-body);
}

.connect-button {
  min-height: 2.75rem;
  border-radius: var(--radius-md);
  background: var(--color-primary);
  color: #ffffff;
  font-size: var(--font-body);
  font-weight: 600;
}

.connect-button:disabled {
  opacity: 0.6;
}

.message {
  font-size: 0.875rem;
  line-height: 1.5;
}

.message.ok {
  color: var(--color-primary);
}

.message.error {
  color: #e5484d;
}

.enter-anyway {
  align-self: flex-start;
  padding: 0;
  font-size: 0.875rem;
  color: var(--color-primary);
  text-decoration: underline;
}

.help {
  font-size: 0.8125rem;
  opacity: 0.58;
  line-height: 1.6;
}
</style>
