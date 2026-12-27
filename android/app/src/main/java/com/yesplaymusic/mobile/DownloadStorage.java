package com.yesplaymusic.mobile;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.UriPermission;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.system.Os;
import android.os.ParcelFileDescriptor;

import com.getcapacitor.JSObject;

import org.json.JSONArray;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/** 只接受应用下载目录里的成品。外部文件操作限定为持久授权的目录与本应用导出的歌曲。 */
final class DownloadStorage extends SQLiteOpenHelper {
  static final String MUSIC_DIR = Environment.DIRECTORY_MUSIC + "/YesPlayMusic";
  private static final int ACCESS = Intent.FLAG_GRANT_READ_URI_PERMISSION |
    Intent.FLAG_GRANT_WRITE_URI_PERMISSION;

  private final ContentResolver resolver;
  private final File directory;

  DownloadStorage(Context context) {
    super(context, "download-exports.db", null, 1);
    resolver = context.getContentResolver();
    directory = new File(context.getFilesDir(), "downloads");
  }

  static final class Failure extends IOException {
    Failure(String reason) { super(reason); }
  }

  @Override
  public void onCreate(SQLiteDatabase db) {
    db.execSQL("CREATE TABLE exports (uri TEXT PRIMARY KEY, identity TEXT NOT NULL, folder TEXT NOT NULL," +
      " name TEXT NOT NULL, mime TEXT NOT NULL, track INTEGER NOT NULL, size INTEGER NOT NULL," +
      " modified INTEGER NOT NULL, lyrics TEXT)");
    db.execSQL("CREATE INDEX exports_identity ON exports(identity)");
  }

  @Override
  public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
    throw new IllegalStateException("Unexpected download database version");
  }

  File root() throws IOException {
    if (!directory.isDirectory() && !directory.mkdirs()) throw new Failure("permission");
    File canonical = directory.getCanonicalFile();
    if (!canonical.getParentFile().equals(directory.getParentFile().getCanonicalFile()) ||
        !canonical.getName().equals(directory.getName())) throw new Failure("permission");
    return canonical;
  }

  private File privateFile(String value, boolean create) throws Exception {
    String base = root().getAbsolutePath() + File.separator;
    String raw = directory.getAbsolutePath() + File.separator;
    // Android 的 /data/user/0 和 /data/data 可能指向同一目录，只允许根目录本身的别名。
    if (value.startsWith(raw)) value = base + value.substring(raw.length());
    File file = new File(value);
    if (!value.startsWith(base) || !file.getCanonicalPath().equals(value)) throw new Failure("permission");
    if (create) {
      File parent = file.getParentFile();
      if (!parent.isDirectory() && !parent.mkdirs()) throw new Failure("permission");
      if (!file.createNewFile()) throw new Failure("conflict");
    }
    if (!file.isFile() || Os.lstat(value).st_nlink != 1 || (!create && file.length() == 0)) {
      throw new Failure("changed");
    }
    return file;
  }

  private static String audioMime(String name) throws Failure {
    String lower = name.toLowerCase(Locale.ROOT);
    if (lower.endsWith(".flac")) return "audio/flac";
    if (lower.endsWith(".mp3")) return "audio/mpeg";
    throw new Failure("conflict");
  }

  private static String[] segments(String relativePath) throws Failure {
    String[] parts = relativePath.split("/", -1);
    if (parts.length > 8) throw new Failure("conflict");
    for (String part : parts) {
      if (part.trim().isEmpty() || part.equals(".") || part.equals("..") ||
          part.getBytes(StandardCharsets.UTF_8).length > 240 ||
          part.matches(".*[\\\\:*?\"<>|\\p{Cntrl}].*")) throw new Failure("conflict");
    }
    return parts;
  }

  private static Uri primaryFolder(String relative) {
    return DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:" + relative);
  }

  private static Uri treeFolder(Uri tree) {
    return DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
  }

  private boolean granted(Uri tree) {
    for (UriPermission permission : resolver.getPersistedUriPermissions()) {
      if (permission.getUri().equals(tree) && permission.isWritePermission() && permission.isReadPermission()) {
        return true;
      }
    }
    return false;
  }

  Uri initialFolder(String dir) {
    Uri tree = Uri.parse(dir);
    return granted(tree) ? treeFolder(tree) : primaryFolder(Environment.DIRECTORY_MUSIC);
  }

  Uri folder(String dir) throws Failure {
    if (dir.isEmpty() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) return primaryFolder(MUSIC_DIR);
    Uri tree = Uri.parse(dir);
    if (!granted(tree)) throw new Failure("permission");
    return treeFolder(tree);
  }

  JSObject grant(Uri tree, int flags) throws IOException {
    // Android 6 尚未提供 DocumentsContract.isTreeUri，直接检查系统选择器返回的树 URI。
    if (!ContentResolver.SCHEME_CONTENT.equals(tree.getScheme()) ||
        tree.getPathSegments().size() != 2 || !"tree".equals(tree.getPathSegments().get(0)) ||
        (flags & ACCESS) != ACCESS) throw new Failure("permission");
    resolver.takePersistableUriPermission(tree, ACCESS);
    Uri target = folder(tree.toString());
    String[] columns = {Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_FLAGS};
    try (Cursor cursor = resolver.query(target, columns, null, null, null)) {
      if (cursor == null || !cursor.moveToFirst() || !Document.MIME_TYPE_DIR.equals(cursor.getString(1)) ||
          (cursor.getInt(2) & Document.FLAG_DIR_SUPPORTS_CREATE) == 0) throw new Failure("permission");
      String id = DocumentsContract.getTreeDocumentId(tree);
      String label = id.startsWith("primary:") ? id.substring(8) : cursor.getString(0);
      JSObject data = new JSObject();
      data.put("dir", tree.toString());
      data.put("name", label == null || label.isEmpty() ? id : label);
      data.put("cancelled", false);
      return data;
    }
  }

  static final class Saved {
    final Uri uri;
    final Uri folder;
    final String name;
    final String mime;
    final long track;
    final long size;
    final long modified;
    String lyrics;

    Saved(Uri uri, Uri folder, String name, String mime, long track, long size, long modified, String lyrics) {
      this.uri = uri;
      this.folder = folder;
      this.name = name;
      this.mime = mime;
      this.track = track;
      this.size = size;
      this.modified = modified;
      this.lyrics = lyrics;
    }

    JSObject response(String status, JSONArray warnings) {
      JSObject data = new JSObject();
      data.put("status", status);
      data.put("path", uri.toString());
      data.put("name", name);
      data.put("bytes", size);
      data.put("mtime", modified);
      data.put("warnings", warnings);
      if (lyrics != null) data.put("lyricsPath", lyrics);
      return data;
    }
  }

  private Saved inspect(Uri uri, Uri folder, String mime, long track, long fallbackSize) throws IOException {
    boolean media = MediaStore.AUTHORITY.equals(uri.getAuthority());
    String timestamp = media ? MediaStore.MediaColumns.DATE_MODIFIED : Document.COLUMN_LAST_MODIFIED;
    String[] columns = {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE, timestamp};
    try (Cursor cursor = resolver.query(uri, columns, null, null, null)) {
      if (cursor == null || !cursor.moveToFirst()) throw new Failure("changed");
      long size = cursor.isNull(1) ? -1 : cursor.getLong(1);
      if (size <= 0) {
        try (ParcelFileDescriptor file = resolver.openFileDescriptor(uri, "r")) {
          if (file == null) throw new Failure("changed");
          size = file.getStatSize();
          if (size < 0) size = fallbackSize;
        }
      }
      if (cursor.isNull(0)) throw new Failure("changed");
      long modified = cursor.getLong(2) * (media ? 1000L : 1L);
      return new Saved(uri, folder, cursor.getString(0), mime, track, size, modified, null);
    }
  }

  private void remember(Saved file, String identity) {
    ContentValues values = new ContentValues();
    values.put("uri", file.uri.toString());
    values.put("identity", identity);
    values.put("folder", file.folder.toString());
    values.put("name", file.name);
    values.put("mime", file.mime);
    values.put("track", file.track);
    values.put("size", file.size);
    values.put("modified", file.modified);
    values.put("lyrics", file.lyrics);
    // 同一路径的 SAF 文件被用户移走后，提供商可能对新文件复用原 URI。
    getWritableDatabase().replaceOrThrow("exports", null, values);
  }

  private Saved lookup(String column, String value) throws IOException {
    String[] fields = {"uri", "folder", "name", "mime", "track", "size", "modified", "lyrics"};
    Saved record;
    try (Cursor cursor = getReadableDatabase().query("exports", fields, column + "=?",
        new String[] {value}, null, null, "rowid DESC", "1")) {
      if (!cursor.moveToFirst()) return null;
      record = new Saved(Uri.parse(cursor.getString(0)), Uri.parse(cursor.getString(1)), cursor.getString(2),
        cursor.getString(3), cursor.getLong(4), cursor.getLong(5), cursor.getLong(6), cursor.getString(7));
    }
    try {
      Saved current = inspect(record.uri, record.folder, record.mime, record.track, record.size);
      if (!record.name.equals(current.name) || record.size != current.size || record.modified != current.modified) {
        return null;
      }
      return record;
    } catch (FileNotFoundException | Failure gone) {
      return null;
    }
  }

  Saved saved(JSObject input) throws IOException {
    Saved record = lookup("uri", input.optString("path", ""));
    if (record == null || record.size != input.optLong("bytes", record.size) ||
        record.modified != input.optLong("mtime", record.modified)) throw new Failure("changed");
    return record;
  }

  boolean exists(JSObject input) throws IOException {
    try {
      saved(input);
      return true;
    } catch (Failure gone) {
      return false;
    }
  }

  private static void copy(InputStream in, OutputStream out, long expected) throws IOException {
    if (in == null || out == null) throw new Failure("disk");
    byte[] buffer = new byte[64 * 1024];
    long total = 0;
    int count;
    while ((count = in.read(buffer)) != -1) {
      total += count;
      if (total > expected) throw new Failure("changed");
      out.write(buffer, 0, count);
    }
    if (total != expected) throw new Failure("changed");
    out.flush();
  }

  JSObject stage(JSObject input) throws Exception {
    Saved file = saved(input);
    String source = input.optString("source", "");
    if (!audioMime(source).equals(file.mime)) throw new Failure("conflict");
    File target = privateFile(source, true);
    try (InputStream in = resolver.openInputStream(file.uri);
         OutputStream out = new FileOutputStream(target)) {
      copy(in, out, file.size);
    }
    JSObject result = new JSObject();
    result.put("source", target.getAbsolutePath());
    result.put("bytes", target.length());
    result.put("mtime", target.lastModified());
    return result;
  }

  private Uri children(Uri folder) {
    return DocumentsContract.buildChildDocumentsUriUsingTree(folder, DocumentsContract.getDocumentId(folder));
  }

  private Uri childFolder(Uri parent, String name) throws IOException {
    String[] fields = {Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_DOCUMENT_ID};
    try (Cursor cursor = resolver.query(children(parent), fields, null, null, null)) {
      if (cursor == null) throw new Failure("permission");
      while (cursor.moveToNext()) {
        if (!name.equalsIgnoreCase(cursor.getString(0))) continue;
        if (!Document.MIME_TYPE_DIR.equals(cursor.getString(1))) throw new Failure("conflict");
        return DocumentsContract.buildDocumentUriUsingTree(parent, cursor.getString(2));
      }
    }
    Uri directory = DocumentsContract.createDocument(resolver, parent, Document.MIME_TYPE_DIR, name);
    if (directory == null) throw new Failure("permission");
    return directory;
  }

  private static String numbered(String original, int number) {
    if (number == 0) return original;
    int dot = original.lastIndexOf('.');
    return original.substring(0, dot) + " (" + number + ")" + original.substring(dot);
  }

  private Uri createDocument(Uri parent, String original, String mime) throws IOException {
    Set<String> names = new HashSet<>();
    String[] fields = {Document.COLUMN_DISPLAY_NAME};
    try (Cursor cursor = resolver.query(children(parent), fields, null, null, null)) {
      if (cursor == null) throw new Failure("permission");
      while (cursor.moveToNext()) {
        String value = cursor.getString(0);
        if (value != null) names.add(value.toLowerCase(Locale.ROOT));
      }
    }
    int number = 0;
    while (names.contains(numbered(original, number).toLowerCase(Locale.ROOT))) number++;
    Uri uri = DocumentsContract.createDocument(resolver, parent, mime, numbered(original, number));
    if (uri == null) throw new Failure("permission");
    return uri;
  }

  private Uri createMedia(String relative, String name, String mime, boolean lyrics) throws IOException {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) throw new Failure("permission");
    Uri collection = lyrics ? MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY) :
      MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
    ContentValues values = new ContentValues();
    values.put(MediaStore.MediaColumns.IS_PENDING, 1);
    values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
    values.put(MediaStore.MediaColumns.RELATIVE_PATH, relative + "/");
    values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
    // MediaStore 为新插入的条目自动选择可用名称，不按文件名打开已有文件。
    Uri uri = resolver.insert(collection, values);
    if (uri == null) throw new Failure("permission");
    return uri;
  }

  private Uri export(File source, Uri parent, String relative, String name, String mime, boolean lyrics)
      throws IOException {
    boolean media = parent == null;
    Uri target;
    if (media) {
      try {
        target = createMedia(relative, name, mime, lyrics);
      } catch (IllegalArgumentException unsupported) {
        // 部分 Android 版本不允许向 Music 写入非音频条目。
        if (!lyrics) throw unsupported;
        String other = Environment.DIRECTORY_DOWNLOADS + relative.substring(Environment.DIRECTORY_MUSIC.length());
        target = createMedia(other, name, mime, true);
      }
    } else {
      target = createDocument(parent, name, mime);
    }
    // 写入仅限刚刚创建的条目。已有歌曲及之前的标签版本保留。
    try (InputStream in = new FileInputStream(source);
         OutputStream out = resolver.openOutputStream(target, "w")) {
      copy(in, out, source.length());
    }
    if (media) {
      ContentValues ready = new ContentValues();
      ready.put(MediaStore.MediaColumns.IS_PENDING, 0);
      if (resolver.update(target, ready, null, null) != 1) throw new Failure("disk");
    }
    return target;
  }

  JSObject publish(JSObject input) throws Exception {
    String dir = input.isNull("dir") ? "" : input.optString("dir", "");
    long track = input.optLong("trackId", 0);
    String quality = input.optString("quality", "");
    String relativePath = input.optString("relativePath", "");
    if (track <= 0 || input.isNull("quality") || quality.isEmpty()) throw new Failure("conflict");
    String[] parts = segments(relativePath);
    String name = parts[parts.length - 1];
    String mime = audioMime(name);
    String identity = new JSONArray().put(dir).put(relativePath).put(track).put(quality).toString();
    Uri parent = dir.isEmpty() ? null : folder(dir);
    if (input.optBoolean("repair")) {
      if (saved(input).track != track) throw new Failure("changed");
    } else {
      Saved previous = lookup("identity", identity);
      if (previous != null) return previous.response("exists", new JSONArray());
    }

    File source = privateFile(input.optString("source", ""), false);
    if (!mime.equals(audioMime(source.getName()))) throw new Failure("conflict");
    String sidecar = input.isNull("lyricsSource") ? "" : input.optString("lyricsSource", "");
    File lyrics = null;
    if (!sidecar.isEmpty()) {
      if (!sidecar.toLowerCase(Locale.ROOT).endsWith(".lrc")) throw new Failure("conflict");
      lyrics = privateFile(sidecar, false);
    }

    String relative = MUSIC_DIR;
    for (int i = 0; i < parts.length - 1; i++) {
      if (parent == null) relative += "/" + parts[i];
      else parent = childFolder(parent, parts[i]);
    }
    Uri uri = export(source, parent, relative, name, mime, false);
    Uri location = parent == null ? primaryFolder(relative) : parent;
    Saved result = inspect(uri, location, mime, track, source.length());
    if (result.size != source.length()) throw new Failure("incomplete");
    JSONArray warnings = new JSONArray();
    if (lyrics != null) {
      try {
        String lyricName = result.name.substring(0, result.name.lastIndexOf('.')) + ".lrc";
        result.lyrics = export(lyrics, parent, relative, lyricName, "application/octet-stream", true).toString();
      } catch (Exception error) {
        warnings.put("lyricsFailed");
      }
    }
    remember(result, identity);
    return result.response("done", warnings);
  }
}
