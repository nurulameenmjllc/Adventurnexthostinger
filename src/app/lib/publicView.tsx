import { createContext, useContext, type ReactNode } from 'react'

/**
 * True inside the signed-out window. Pages that read a member endpoint use it to
 * pick the read-only twin instead, without knowing anything about the session.
 */
const PublicViewContext = createContext(false)

export function PublicViewProvider({ children }: { children: ReactNode }) {
  return <PublicViewContext.Provider value>{children}</PublicViewContext.Provider>
}

export const usePublicView = () => useContext(PublicViewContext)
