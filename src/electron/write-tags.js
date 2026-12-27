import { File, Picture, PictureType, ByteVector } from 'node-taglib-sharp';

export function writeTags(filePath, meta) {
  const file = File.createFromPath(filePath);
  try {
    const tag = file.tag;
    tag.title = meta.name;
    if (meta.artists.length) tag.performers = meta.artists;
    if (meta.albumArtists.length) tag.albumArtists = meta.albumArtists;
    if (meta.album) tag.album = meta.album;
    if (meta.trackNo) tag.track = meta.trackNo;
    if (meta.disc) tag.disc = meta.disc;
    if (meta.discCount) tag.discCount = meta.discCount;
    if (meta.year) tag.year = meta.year;
    if (meta.lyrics) tag.lyrics = meta.lyrics;
    const marker = 'YesPlayMusic ID=' + meta.trackId;
    if (!(tag.comment || '').split('\n').includes(marker))
      tag.comment = [tag.comment, marker].filter(Boolean).join('\n');
    if (meta.cover) {
      const mime = meta.cover[0] === 0xff ? 'image/jpeg' : 'image/png';
      tag.pictures = [
        Picture.fromFullData(
          ByteVector.fromByteArray(meta.cover),
          PictureType.FrontCover,
          mime,
          'Cover'
        ),
      ];
    }
    file.save();
  } finally {
    file.dispose();
  }
}
