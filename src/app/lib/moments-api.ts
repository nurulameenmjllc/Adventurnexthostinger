import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import type { MomentsAdminList, MomentsFeed, Moment, MomentInput, MomentStatus } from '../../shared/moments'
import { api } from './api'

export const useMomentsFeed = () =>
  useQuery({
    queryKey: ['moments', 'feed'],
    queryFn: () => api<MomentsFeed>('/moments'),
    staleTime: 60_000,
  })

export const useMoment = (id: string | undefined) =>
  useQuery({
    queryKey: ['moments', 'detail', id],
    queryFn: () => api<{ moment: Moment }>(`/moments/${encodeURIComponent(id ?? '')}`),
    enabled: Boolean(id),
    retry: false,
  })

export const useMomentsAdmin = (enabled = true) =>
  useQuery({
    queryKey: ['moments', 'admin'],
    queryFn: () => api<MomentsAdminList>('/moments/admin/list'),
    enabled,
    staleTime: 0,
  })

export async function uploadMomentImage(file: File): Promise<{ key: string; url: string }> {
  const form = new FormData()
  form.set('file', file)
  return api<{ key: string; url: string }>('/moments/admin/upload', { method: 'POST', body: form })
}

export async function createMoment(input: MomentInput): Promise<Moment> {
  const result = await api<{ moment: Moment }>('/moments/admin/posts', { method: 'POST', json: input })
  return result.moment
}

export async function updateMoment(id: string, input: MomentInput): Promise<Moment> {
  const result = await api<{ moment: Moment }>(`/moments/admin/posts/${encodeURIComponent(id)}`, {
    method: 'PUT',
    json: input,
  })
  return result.moment
}

export async function momentAction(
  id: string,
  action: 'publish' | 'schedule' | 'unpublish' | 'archive' | 'restore',
  publishAt?: number | null,
): Promise<Moment> {
  const result = await api<{ moment: Moment }>(`/moments/admin/posts/${encodeURIComponent(id)}/action`, {
    method: 'POST',
    json: { action, ...(publishAt !== undefined ? { publishAt } : {}) },
  })
  return result.moment
}

export const useMomentMutations = () => {
  const client = useQueryClient()
  const invalidate = () => client.invalidateQueries({ queryKey: ['moments'] })
  return {
    invalidate,
    upload: useMutation({ mutationFn: uploadMomentImage }),
    create: useMutation({ mutationFn: createMoment, onSuccess: invalidate }),
    update: useMutation({
      mutationFn: ({ id, input }: { id: string; input: MomentInput }) => updateMoment(id, input),
      onSuccess: invalidate,
    }),
    action: useMutation({
      mutationFn: ({ id, action, publishAt }: { id: string; action: 'publish' | 'schedule' | 'unpublish' | 'archive' | 'restore'; publishAt?: number | null }) =>
        momentAction(id, action, publishAt),
      onSuccess: invalidate,
    }),
  }
}

export type { Moment, MomentInput, MomentStatus, MomentsFeed, MomentsAdminList }
