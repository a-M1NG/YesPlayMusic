<template>
  <div
    ref="row"
    class="cover-row"
    data-layout-block="cover-row"
    :data-columns="columns"
    :data-max-columns="columnNumber"
    :style="rowStyles"
  >
    <div
      v-for="item in items"
      :key="item.id"
      class="item"
      :class="{ artist: type === 'artist' }"
    >
      <Cover
        :id="item.id"
        :image-url="getImageUrl(item)"
        :type="type"
        :play-button-size="type === 'artist' ? 26 : playButtonSize"
      />
      <div class="text">
        <div v-if="showPlayCount" class="info">
          <span class="play-count"
            ><svg-icon icon-class="play" />{{
              item.playCount | formatPlayCount
            }}
          </span>
        </div>
        <div class="title" :style="{ fontSize: subTextFontSize }">
          <span v-if="isExplicit(item)" class="explicit-symbol"
            ><ExplicitSymbol
          /></span>
          <span v-if="isPrivacy(item)" class="lock-icon">
            <svg-icon icon-class="lock"
          /></span>
          <router-link :to="getTitleLink(item)">{{ item.name }}</router-link>
        </div>
        <div v-if="type !== 'artist' && subText !== 'none'" class="info">
          <span v-html="getSubText(item)"></span>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import Cover from '@/components/Cover.vue';
import ExplicitSymbol from '@/components/ExplicitSymbol.vue';
import viewport from '@/mixins/viewport';
import { countColumns, observeSize } from '@/utils/layout';

// 封面在网格里的最小宽度，与 responsive.scss 的 --cover-min 保持一致
const COVER_MIN_REM = 8.25;

export default {
  name: 'CoverRow',
  components: {
    Cover,
    ExplicitSymbol,
  },
  mixins: [viewport],
  props: {
    items: { type: Array, required: true },
    type: { type: String, required: true },
    subText: { type: String, default: 'none' },
    subTextFontSize: { type: String, default: '16px' },
    showPlayCount: { type: Boolean, default: false },
    columnNumber: { type: Number, default: 5 },
    gap: { type: String, default: '44px 24px' },
    playButtonSize: { type: Number, default: 22 },
  },
  data() {
    return {
      containerWidth: 0,
    };
  },
  computed: {
    // gap 可能是 "44px 24px" 这样的两值写法，第二个值才是列间距
    gapParts() {
      const parts = String(this.gap).trim().split(/\s+/).filter(Boolean);
      return [parts[0] || '0px', parts[1] || parts[0] || '0px'];
    },
    horizontalGap() {
      return this.gapValueToPx(this.gapParts[1]);
    },
    minItemWidth() {
      return COVER_MIN_REM * this.rootFontSize;
    },
    columns() {
      // 首帧宽度未知时先按窄屏两列渲染，挂载后的测量会立即纠正
      if (!this.containerWidth) {
        return Math.max(1, Math.min(this.columnNumber, 2));
      }
      return countColumns(
        this.containerWidth,
        this.minItemWidth,
        this.columnNumber,
        this.horizontalGap
      );
    },
    rowStyles() {
      return {
        gridTemplateColumns: `repeat(${this.columns}, minmax(0, 1fr))`,
        gap: `${this.gapParts[0]} ${this.gapParts[1]}`,
      };
    },
  },
  mounted() {
    this.unwatchSize = observeSize(this.$refs.row, ({ width }) => {
      this.containerWidth = width;
    });
  },
  beforeDestroy() {
    if (this.unwatchSize) this.unwatchSize();
  },
  methods: {
    gapValueToPx(value) {
      const match = /^(-?\d*\.?\d+)(px|rem|em)?$/.exec(String(value).trim());
      if (!match) return 0;
      const amount = parseFloat(match[1]);
      const unit = match[2] || 'px';
      return unit === 'px' ? amount : amount * this.rootFontSize;
    },
    getSubText(item) {
      if (this.subText === 'copywriter') return item.copywriter;
      if (this.subText === 'description') return item.description;
      if (this.subText === 'updateFrequency') return item.updateFrequency;
      if (this.subText === 'creator') return 'by ' + item.creator.nickname;
      if (this.subText === 'releaseYear')
        return new Date(item.publishTime).getFullYear();
      if (this.subText === 'artist') {
        if (item.artist !== undefined)
          return `<a href="/artist/${item.artist.id}">${item.artist.name}</a>`;
        if (item.artists !== undefined)
          return `<a href="/artist/${item.artists[0].id}">${item.artists[0].name}</a>`;
      }
      if (this.subText === 'albumType+releaseYear') {
        let albumType = item.type;
        if (item.type === 'EP/Single') {
          albumType = item.size === 1 ? 'Single' : 'EP';
        } else if (item.type === 'Single') {
          albumType = 'Single';
        } else if (item.type === '专辑') {
          albumType = 'Album';
        }
        return `${albumType} · ${new Date(item.publishTime).getFullYear()}`;
      }
      if (this.subText === 'appleMusic') return 'by Apple Music';
    },
    isPrivacy(item) {
      return this.type === 'playlist' && item.privacy === 10;
    },
    isExplicit(item) {
      return this.type === 'album' && (item.mark & 1048576) === 1048576;
    },
    getTitleLink(item) {
      return `/${this.type}/${item.id}`;
    },
    getImageUrl(item) {
      if (item.img1v1Url) {
        let img1v1ID = item.img1v1Url.split('/');
        img1v1ID = img1v1ID[img1v1ID.length - 1];
        if (img1v1ID === '5639395138885805.jpg') {
          // 没有头像的歌手，网易云返回的img1v1Url并不是正方形的 😅😅😅
          return 'https://p2.music.126.net/VnZiScyynLG7atLIZ2YPkw==/18686200114669622.jpg?param=512y512';
        }
      }
      let img = item.img1v1Url || item.picUrl || item.coverImgUrl;
      return `${img?.replace('http://', 'https://')}?param=512y512`;
    },
  },
};
</script>

<style lang="scss" scoped>
.cover-row {
  display: grid;
  width: 100%;
  min-width: 0;
  align-items: start;
}

.item {
  min-width: 0;
  color: var(--color-text);
  .text {
    margin-top: 8px;
    .title {
      font-size: clamp(0.8125rem, 0.75rem + 0.3vw, 1rem);
      font-weight: 600;
      line-height: 1.35;
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      overflow: hidden;
      word-break: break-all;
    }
    .info {
      font-size: clamp(0.6875rem, 0.65rem + 0.2vw, 0.75rem);
      opacity: 0.68;
      line-height: 1.4;
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      overflow: hidden;
      word-break: break-word;
    }
  }
}

.item.artist {
  display: flex;
  flex-direction: column;
  text-align: center;
  .cover {
    display: flex;
  }
  .title {
    margin-top: 4px;
  }
}

.explicit-symbol {
  opacity: 0.28;
  color: var(--color-text);
  float: right;
  .svg-icon {
    margin-bottom: -3px;
  }
}

.lock-icon {
  opacity: 0.28;
  color: var(--color-text);
  margin-right: 4px;
  // float: right;
  .svg-icon {
    height: 12px;
    width: 12px;
  }
}

.play-count {
  font-weight: 600;
  opacity: 0.58;
  color: var(--color-text);
  font-size: clamp(0.6875rem, 0.65rem + 0.2vw, 0.75rem);
  .svg-icon {
    margin-right: 3px;
    height: 8px;
    width: 8px;
  }
}
</style>
