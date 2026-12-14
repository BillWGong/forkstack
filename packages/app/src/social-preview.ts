const brand = {
  url: '/social-preview.png',
  alt: 'forkstack links three branches in a fork to three stacked pull requests in the upstream repository.'
}

export function socialPreview(path: string, title: string, description: string, image = brand) {
  return [
    { property: 'og:type', content: 'website' },
    { property: 'og:site_name', content: 'forkstack' },
    { property: 'og:url', content: `https://forkstack.dev${path}` },
    { property: 'og:title', content: title },
    { property: 'og:description', content: description },
    { property: 'og:image', content: image.url },
    { property: 'og:image:type', content: 'image/png' },
    { property: 'og:image:width', content: '1200' },
    { property: 'og:image:height', content: '630' },
    { property: 'og:image:alt', content: image.alt },
    { name: 'twitter:card', content: 'summary_large_image' },
    { name: 'twitter:title', content: title },
    { name: 'twitter:description', content: description },
    { name: 'twitter:image', content: image.url },
    { name: 'twitter:image:alt', content: image.alt }
  ]
}
