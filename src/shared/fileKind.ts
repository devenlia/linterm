/** Kinds of files that have a symbol of their own in file lists */
export type FileKind = 'text' | 'code' | 'script' | 'config' | 'log' | 'archive' | 'image' | 'media' | 'key' | 'database' | 'other'

const EXTENSIONS: Record<Exclude<FileKind, 'other'>, string> = {
  text: 'txt md markdown rst adoc pdf doc docx odt rtf csv tsv tex',
  code: 'c h cc cpp hpp cs go rs java kt swift js mjs cjs jsx ts tsx vue svelte php rb py lua sql html htm css scss sass less xml xsl tf',
  script: 'sh bash zsh fish ksh csh ps1 bat cmd awk',
  config: 'conf cfg cnf config ini env yml yaml toml json json5 properties service socket timer mount target rules list repo htaccess',
  log: 'log out err journal',
  archive: 'tar gz tgz bz2 tbz xz txz zst lz4 zip 7z rar deb rpm apk jar war iso img',
  image: 'png jpg jpeg gif webp avif svg ico bmp tif tiff heic',
  media: 'mp3 wav flac ogg m4a mp4 mkv mov avi webm',
  key: 'key pem crt cer csr p12 pfx pub gpg asc kdbx jks',
  database: 'db sqlite sqlite3 mdb dump ibd frm rdb'
}
const BY_EXTENSION = new Map(Object.entries(EXTENSIONS).flatMap(([kind, list]) => list.split(' ').map((ext) => [ext, kind as FileKind] as const)))

const NAMES: [RegExp, FileKind][] = [
  [/^(authorized_keys|known_hosts|id_(rsa|dsa|ecdsa|ed25519))$/, 'key'],
  [/^(readme|license|licence|copying|changelog|authors|notice)$/, 'text'],
  [/^(syslog|messages|dmesg|wtmp|btmp|lastlog)$/, 'log'],
  [/_config$/, 'config'],
  [/^\.env(\..+)?$/, 'config'],
  [/^\.(profile|bash_profile|bash_logout|(bash|zsh)rc)$/, 'script'],
  [/^\.(vimrc|gitconfig|gitignore|gitattributes|dockerignore|editorconfig|npmrc|netrc|htaccess)$/, 'config'],
  [/^(dockerfile|containerfile|makefile|jenkinsfile|vagrantfile|gemfile|procfile)(\..+)?$/, 'config'],
  [/^(fstab|hosts|hostname|passwd|group|shadow|sudoers|crontab|exports|resolv\.conf)$/, 'config']
]

/** The kind of a file, from its name alone */
export function fileKind(name: string): FileKind {
  const lower = name.toLowerCase()
  for (const [pattern, kind] of NAMES) if (pattern.test(lower)) return kind
  // Rotated and saved files: "syslog.1", "nginx.conf.bak", "access.log.2"
  const base = lower.replace(/(\.(\d+|bak|old|orig|save|tmp|sample|example|dpkg-(dist|old|new)|rpm(save|new)))+$|~$/, '')
  if (base && base !== lower) return fileKind(base)
  const dot = lower.lastIndexOf('.')
  return (dot > 0 && BY_EXTENSION.get(lower.slice(dot + 1))) || 'other'
}
