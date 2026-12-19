export function Contact() {
  return (
    <div className="mx-auto max-w-[720px] px-6 py-16">
      <h1 className="text-2xl font-semibold">Contact</h1>
      <p className="mt-4 text-muted">Get in touch with Adventur Next.</p>
      <p className="mt-2 text-muted">Email: info@adventurnext.com</p>
      <div className="mt-6 grid gap-4">
        <a href="mailto:info@adventurnext.com" className="flex items-center gap-2">Email</a>
        <a href="chat.whatsapp.com" target="_blank" rel="noreferrer">WhatsApp</a>
        <a href="https://www.instagram.com/adventurnext" target="_blank" rel="noreferrer">Instagram</a>
      </div>
    </div>
  )
}