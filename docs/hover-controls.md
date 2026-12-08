# Per-sieve hover controls

The sieve editor has two independent switches, both enabled by default:

- **Video on title hover** allows the sieve to run when hovering a text link.
- **Video on cover hover** allows the sieve to run when hovering an image, video poster or supported CSS background/overlay.

These controls gate the whole sieve at the hover entry point. They do not classify and remove individual video results after resolution. Disabling an entrance on a mixed image/video sieve also disables its image results at that entrance; other eligible sieves can still run. The title/cover classification uses the hovered DOM area, not the title metadata of a media file.

## Supplemental cover sieves

Expand **High-resolution cover fallback** and paste either a single Imagus sieve object or an object mapping names to sieve objects. Click **Check format**, then save. JSON, field types and Link/Img regular expressions are validated before saving. This checks syntax, not whether the website or media URL works.

Example that removes Bilibili thumbnail resizing suffixes:

~~~json
{
  "Bilibili cover": {
    "img": "^(i\\d+\\.hdslb\\.com/bfs/[^?#@]+)(?:@[^?#]*)?(?:\\?[^#]*)?$",
    "to": "https://$1"
  }
}
~~~

Supplemental sieves run before their parent, only while **Video on cover hover** is off. They are scoped to cover hovers matching the parent's Link or Img expression. Disabling the parent disables its supplemental sieves too. With no supplemental sieve, other matching image sieves and normal image fallback remain available; a higher-resolution image is not guaranteed.

The fields titleVideo, coverVideo and coverRules are stored with the sieve, survive export/import, and are preserved during repository updates when the sieve name stays the same. An absent toggle is treated as enabled. Supplemental sieves are compiled at runtime and are not inserted into the saved sieve collection.

## X.COM compatibility

The default video-enabled path retains the original X.COM resolver and album data. Hover policy is carried through virtual rule targets, but thumbnail media is not reused on those targets: doing so would loop Img → To → Link resolution back into Img. Album navigation keeps the original hover context.

With cover video disabled, compatible X.COM sieves get an image-only fallback after user-supplied cover sieves. This fallback collects supported twimg images and video posters currently present in the nearest post article, excluding nested articles; selects the hovered item; and returns an album with orig, large and original-thumbnail alternatives. It does not fetch missing media from the post API. Media absent from the page DOM cannot appear in that fallback album.

Compatibility detection currently requires the parent's Img pattern to contain twimg, Link pattern to contain twitter, and To script to contain img_id/. Other X sieve variants may require supplemental cover sieves. No bundled sieve or original resolver script is rewritten.

Transparent overlays can span both a title and its cover. Moving between those areas invalidates the old hover cache and pending resolutions. Resolver replies from the old area are ignored.

## Validation and remaining manual checks

See tests/hover-controls/README.md for automated checks. They exercise the real options page, background sieve compilation, content routing, X resolver and wheel handler with local fixtures. They do not verify live X API availability or video decoding.

Before merging, manually check representative image-only and mixed-media sieves, real X posts with one and multiple videos, title/cover overlays, and album wheel navigation. Chrome and Firefox builds are supported; Firefox runtime behavior needs a separate manual check.
