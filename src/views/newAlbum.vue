<template>
  <div class="newAlbum">
    <h1>{{ $t('home.newAlbum') }}</h1>
    <div class="playlist-row">
      <div class="playlists">
        <CoverRow
          type="album"
          :items="albums"
          sub-text="artist"
          :show-play-button="true"
        />
      </div>
    </div>
  </div>
</template>

<script>
import { newAlbums } from '@/api/album';
import NProgress from 'nprogress';

import CoverRow from '@/components/CoverRow.vue';

export default {
  components: {
    CoverRow,
  },
  data() {
    return {
      albums: [],
    };
  },
  created() {
    newAlbums({
      area: 'EA',
      limit: 100,
    }).then(data => {
      this.albums = data.albums;
      NProgress.done();
    });
  },
};
</script>

<style lang="scss" scoped>
h1 {
  color: var(--color-text);
  font-size: var(--font-display);
  margin: 0 0 clamp(1rem, 2vw, 1.5rem);
  overflow-wrap: anywhere;
}
</style>
