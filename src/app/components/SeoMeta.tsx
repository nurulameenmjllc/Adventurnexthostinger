// SEO Meta Tags helper for Adventur Next
// Sets proper title, description, and Open Graph tags for each page

import { useEffect } from 'react'

type SeoMetaOptions = {
  title: string
  description: string
  ogTitle?: string
  ogDescription?: string
  images?: string[]
  type?: 'website' | 'article' | 'profile'
  url?: string
  twitterId?: string
}

export function initSeoMeta({
  title,
  description,
  ogTitle,
  ogDescription,
  images,
  type = 'website',
  url: ogUrl,
  twitterId,
}: SeoMetaOptions) {
  useEffect(() => {
    document.title = title

    const existingDescriptions = document.querySelectorAll('meta[name="description"]')
    existingDescriptions.forEach((el) => el.remove())

    const previousOgTags = document.querySelectorAll('meta[property^="og:"], meta[name^="twitter:"]')
    previousOgTags.forEach((el) => el.remove())

    const descMeta = document.createElement('meta')
    descMeta.name = 'description'
    descMeta.content = description
    document.head.appendChild(descMeta)

    const finalOgTitle = ogTitle || title
    const finalOgDescription = ogDescription || description
    const finalOgImage = images?.[0]
    const finalOgUrl = ogUrl || window.location.href

    const ogConfig: Array<{ property: string; content: string }> = [
      { property: 'og:title', content: finalOgTitle },
      { property: 'og:description', content: finalOgDescription },
      { property: 'og:type', content: type },
      { property: 'og:url', content: finalOgUrl },
    ]

    if (finalOgImage) {
      ogConfig.push({ property: 'og:image', content: finalOgImage })
    }

    ogConfig.forEach(({ property, content }) => {
      const tag = document.createElement('meta')
      tag.setAttribute('property', property)
      tag.setAttribute('content', content)
      document.head.appendChild(tag)
    })

    if (twitterId) {
      const twitterConfig: Array<{ name: string; content: string }> = [
        { name: 'twitter:card', content: 'summary_large_image' },
        { name: 'twitter:title', content: finalOgTitle },
        { name: 'twitter:description', content: finalOgDescription },
        { name: 'twitter:image', content: finalOgImage || images?.[0] || '' },
        { name: 'twitter:site', content: twitterId },
      ]
      twitterConfig.forEach(({ name, content }) => {
        const tag = document.createElement('meta')
        tag.name = name
        tag.content = content
        document.head.appendChild(tag)
      })
    }
  }, [title, description, ogTitle, ogDescription, images, type, ogUrl, twitterId])
}