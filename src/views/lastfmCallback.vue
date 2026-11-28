<template>
  <div class="lastfm-callback">
    <div class="section-1">
      <img src="/img/logos/yesplaymusic.png" />
      <svg-icon icon-class="x"></svg-icon>
      <img src="/img/logos/lastfm.png" />
    </div>
    <div class="message">{{ message }}</div>
    <button v-show="done" @click="close"> 完成 </button>
  </div>
</template>

<script>
import { authGetSession } from '@/api/lastfm';

export default {
  name: 'LastfmCallback',
  data() {
    return { message: '请稍等...', done: false };
  },
  created() {
    const token = new URLSearchParams(window.location.search).get('token');
    if (!token) {
      this.message = '连接失败，请重试或联系开发者（无Token）';
      this.done = true;
      return;
    }
    authGetSession(token).then(result => {
      if (!result.data.session) {
        this.message = '连接失败，请重试或联系开发者（无Session）';
        this.done = true;
        return;
      }
      localStorage.setItem('lastfm', JSON.stringify(result.data.session));
      this.$store.commit('updateLastfm', result.data.session);
      this.message = '已成功连接到 Last.fm';
      this.done = true;
    });
  },
  methods: {
    close() {
      window.close();
    },
  },
};
</script>

<style lang="scss" scoped>
.lastfm-callback {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  box-sizing: border-box;
  min-height: calc(
    var(--app-height, 100vh) - var(--nav-height) - var(--player-height)
  );
  padding: 1rem;
}
.section-1 {
  margin-bottom: 16px;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  img {
    height: 64px;
    margin: clamp(0.5rem, 2vw, 1.25rem);
  }
  .svg-icon {
    height: 24px;
    width: 24px;
    color: rgba(82, 82, 82, 0.28);
  }
}

.message {
  font-size: clamp(1.0625rem, 1rem + 1vw, 1.4rem);
  font-weight: 500;
  text-align: center;
  color: var(--color-text);
}

button {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
  font-weight: 600;
  background-color: var(--color-primary-bg);
  color: var(--color-primary);
  border-radius: 8px;
  margin-top: 24px;
  transition: 0.2s;
  padding: 8px 16px;
  min-height: 2.75rem;
  box-sizing: border-box;
  &:hover {
    transform: scale(1.06);
  }
  &:active {
    transform: scale(0.94);
  }
}
</style>
