"use client";

import { Stethoscope, Building2, Home, Search, Menu, X, User, Calendar, Heart, LayoutDashboard, Siren, MessageCircle, LogOut, Clock, Users, BarChart3, Settings, Globe, Briefcase, ClipboardList, ShieldCheck } from "lucide-react";
import { useState, useEffect } from "react";
import { useAuth } from "@/context/AuthContext";
import { usePathname, useRouter } from "next/navigation";
import { useInstantNav } from "../hooks/useInstantNav";

interface MobileBottomNavigationProps { currentPath?: string; className?: string; }
type NavItem = { href: string; icon: any; label: string };

export default function MobileBottomNavigation({ currentPath, className = "" }: MobileBottomNavigationProps = {}) {
  const pathname = usePathname();
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [query, setQuery] = useState("");
  let auth: ReturnType<typeof useAuth> | null = null;
  try { auth = useAuth(); } catch { auth = null; }
  const user = auth?.user ?? null;
  const role = user?.role;
  // Search is only for patients and non-logged-in visitors.
  const showSearch = !user || role === "PATIENT";

  useEffect(() => { setDrawerOpen(false); setQuery(typeof window !== "undefined" ? window.location.search : ""); }, [pathname]);
  useEffect(() => {
    document.body.style.overflow = drawerOpen ? "hidden" : "";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setDrawerOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = ""; window.removeEventListener("keydown", onKey); };
  }, [drawerOpen]);
  const { getNavProps } = useInstantNav();
  const activePath = currentPath || pathname;

  const navItems: NavItem[] =
    role === "DOCTOR" ? [
      { href: "/dashboard", icon: LayoutDashboard, label: "Overview" },
      { href: "/dashboard?tab=appointments", icon: Calendar, label: "Appts" },
      { href: "/dashboard?tab=slots", icon: Clock, label: "Slots" },
      { href: "/dashboard?tab=patients", icon: Users, label: "Patients" },
    ] : role === "HOSPITAL_ADMIN" ? [
      { href: "/dashboard", icon: LayoutDashboard, label: "Overview" },
      { href: "/dashboard?tab=management", icon: Stethoscope, label: "Doctors" },
      { href: "/dashboard?tab=appointments", icon: Calendar, label: "Appts" },
      { href: "/dashboard?tab=analytics", icon: BarChart3, label: "Analytics" },
    ] : role === "SLOT_ADMIN" ? [
      { href: "/slot-admin", icon: LayoutDashboard, label: "Queue" },
      { href: "/slot-admin#appointments", icon: Calendar, label: "Appts" },
      { href: "/slot-admin#assigned-slots", icon: Clock, label: "Slots" },
      { href: "/slot-admin#doctor-timing", icon: User, label: "Timing" },
    ] : role === "ADMIN" ? [
      { href: "/admin-secure-panel-7x9y2z-2024", icon: ShieldCheck, label: "Admin" },
      { href: "/doctors", icon: Stethoscope, label: "Doctors" },
      { href: "/hospitals", icon: Building2, label: "Hospitals" },
      { href: "/dashboard", icon: LayoutDashboard, label: "Overview" },
    ] : role === "PATIENT" ? [
      { href: "/", icon: Home, label: "Home" },
      { href: "/doctors", icon: Stethoscope, label: "Doctors" },
      { href: "/search", icon: Search, label: "Search" },
      { href: "/dashboard?tab=appointments", icon: Calendar, label: "Bookings" },
    ] : [
      { href: "/", icon: Home, label: "Home" },
      { href: "/doctors", icon: Stethoscope, label: "Doctors" },
      { href: "/hospitals", icon: Building2, label: "Hospitals" },
      { href: "/search", icon: Search, label: "Search" },
    ];

  const drawerItems: NavItem[] =
    role === "DOCTOR" ? [
      { href: "/dashboard?tab=staff", icon: Briefcase, label: "My Staff" },
      { href: "/dashboard?tab=website", icon: Globe, label: "My Website" },
      { href: "/dashboard/profile", icon: User, label: "Profile" },
      { href: "/dashboard?tab=settings", icon: Settings, label: "Settings" },
    ] : role === "HOSPITAL_ADMIN" ? [
      { href: "/dashboard?tab=staff", icon: Briefcase, label: "Hospital Staff" },
      { href: "/hospital-admin/profile", icon: Building2, label: "Hospital Info" },
      { href: "/dashboard?tab=analytics", icon: BarChart3, label: "Analytics" },
      { href: "/dashboard?tab=settings", icon: Settings, label: "Settings" },
    ] : role === "SLOT_ADMIN" ? [
      { href: "/slot-admin#pending-bookings", icon: ClipboardList, label: "Pending" },
      { href: "/slot-admin#emergency-requests", icon: ShieldCheck, label: "Emergency" },
      { href: "/slot-admin#time-off", icon: Clock, label: "Time-Off" },
      { href: "/dashboard/profile", icon: User, label: "My Profile" },
    ] : role === "ADMIN" ? [
      { href: "/admin-secure-panel-7x9y2z-2024", icon: ShieldCheck, label: "Admin Panel" },
      { href: "/dashboard", icon: LayoutDashboard, label: "Dashboard" },
    ] : role === "PATIENT" ? [
      { href: "/dashboard", icon: LayoutDashboard, label: "Dashboard" },
      { href: "/dashboard/family", icon: Users, label: "Family" },
      { href: "/dashboard/family?tab=records", icon: ClipboardList, label: "Records" },
      { href: "/saved", icon: Heart, label: "Saved" },
      { href: "/dashboard/profile", icon: User, label: "Profile" },
      { href: "/hospitals", icon: Building2, label: "Hospitals" },
    ] : [
      { href: "/login", icon: User, label: "Sign In" },
      { href: "/register", icon: ClipboardList, label: "Register" },
      { href: "/saved", icon: Heart, label: "Saved" },
      { href: "/login/doctors", icon: Stethoscope, label: "Doctor / Hospital" },
    ];

  const isActive = (href: string) => {
    if (href === "/") return activePath === "/" || activePath === "";
    const [path, qs] = href.split("?");
    if (qs) {
      const tab = new URLSearchParams(qs).get("tab");
      return activePath === path && new URLSearchParams(query).get("tab") === tab;
    }
    if (path === "/dashboard") return activePath === path && !new URLSearchParams(query).get("tab");
    return activePath === path || activePath?.startsWith(path + "/");
  };

  const handleNavigation = (e: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    e.preventDefault(); setDrawerOpen(false);
    if (href === "/" && typeof window !== "undefined") {
      const host = window.location.hostname, path = window.location.pathname;
      if (path.startsWith("/hospital-site/") || path.startsWith("/site/") || path.startsWith("/doctor-site/")) {
        window.location.href = window.location.origin + "/"; return;
      }
      if (host.includes(".localhost") && host !== "localhost") {
        const port = window.location.port ? `:${window.location.port}` : "";
        window.location.href = `${window.location.protocol}//localhost${port}/`; return;
      }
      const parts = host.split(".");
      const isDeploymentHost = host.endsWith(".vercel.app") || host.endsWith(".onrender.com");
      if (!isDeploymentHost && parts.length > 2 && parts[0] !== "www") {
        const port = window.location.port ? `:${window.location.port}` : "";
        window.location.href = `${window.location.protocol}//${parts.slice(-2).join(".")}${port}/`; return;
      }
    }
    if (href.startsWith("/dashboard?tab=") && pathname === "/dashboard") {
      router.replace(href, { scroll: false }); setQuery("?" + href.split("?")[1]); return;
    }
    router.push(href);
  };

  const tabCls = (active: boolean) =>
    `relative flex flex-col items-center justify-center gap-0.5 min-h-[52px] rounded-2xl py-1.5 transition-all duration-200 active:scale-95 ${active ? "bg-gradient-to-br from-teal-400 to-blue-600 text-white shadow-lg shadow-blue-600/30" : "text-slate-300 hover:text-white hover:bg-white/10"}`;

  return (
    <nav className={`fixed bottom-0 inset-x-0 z-50 md:hidden px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pointer-events-none ${className}`} role="navigation" aria-label="Mobile bottom navigation">
      <div className="pointer-events-auto mx-auto max-w-md rounded-[26px] bg-slate-900/95 backdrop-blur-xl shadow-2xl shadow-slate-900/40 ring-1 ring-white/10 p-1.5">
        <div className="grid grid-cols-5 gap-1">
          {navItems.map((item) => {
            const Icon = item.icon; const active = isActive(item.href);
            return (
              <a key={item.href + item.label} href={item.href} onClick={(e) => handleNavigation(e, item.href)} {...getNavProps(item.href)}
                className={tabCls(active)} aria-label={item.label} aria-current={active ? "page" : undefined}>
                <Icon className={`w-5 h-5 ${active ? "scale-110" : ""} transition-transform`} aria-hidden="true" />
                <span className={`text-[10px] leading-none ${active ? "font-bold" : "font-medium"}`}>{item.label}</span>
                {active && <span className="absolute -bottom-0.5 w-1 h-1 rounded-full bg-white" />}
              </a>
            );
          })}
          <button type="button" onClick={() => setDrawerOpen(true)} aria-label="Open more menu" aria-expanded={drawerOpen} className={tabCls(drawerOpen)}>
            <Menu className="w-5 h-5" aria-hidden="true" />
            <span className="text-[10px] leading-none font-medium">More</span>
          </button>
        </div>
      </div>

      <div className={`fixed inset-0 z-[60] md:hidden transition pointer-events-auto ${drawerOpen ? "" : "pointer-events-none"}`} aria-hidden={!drawerOpen}>
        <div onClick={() => setDrawerOpen(false)} className={`absolute inset-0 bg-black/50 backdrop-blur-[2px] transition-opacity duration-300 ${drawerOpen ? "opacity-100" : "opacity-0"}`} />
        <div role="dialog" aria-label="More menu" className={`absolute bottom-0 inset-x-0 bg-white rounded-t-[28px] shadow-2xl p-5 pb-[max(2rem,env(safe-area-inset-bottom))] transition-transform duration-300 ease-out ${drawerOpen ? "translate-y-0" : "translate-y-full"}`}>
          <div className="mx-auto mb-4 h-1.5 w-12 rounded-full bg-slate-200" />
          <div className="flex items-center gap-3 mb-4">
            <span className="w-11 h-11 rounded-2xl bg-gradient-to-br from-teal-400 to-blue-600 flex items-center justify-center text-white font-bold">
              {user ? user.email.charAt(0).toUpperCase() : <User className="w-5 h-5" />}
            </span>
            <div className="flex-1 min-w-0">
              <p className="font-semibold truncate">{user ? user.email : "Welcome to HealTara"}</p>
              <p className="text-xs text-gray-500">{user ? user.role.replace(/_/g, " ") : "Sign in for bookings & records"}</p>
            </div>
            <button onClick={() => setDrawerOpen(false)} aria-label="Close menu" className="p-2 rounded-full hover:bg-gray-100"><X className="w-5 h-5" /></button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {drawerItems.map((item) => {
              const Icon = item.icon; const active = isActive(item.href);
              return (
                <a key={item.label} href={item.href} onClick={(e) => handleNavigation(e, item.href)}
                  className={`flex items-center gap-2 rounded-2xl px-3 py-3 text-sm font-medium transition active:scale-[0.98] ${active ? "bg-blue-50 text-blue-700 ring-1 ring-blue-200" : "bg-gray-50 text-gray-700"}`}>
                  <Icon className="w-5 h-5 shrink-0" />{item.label}
                </a>
              );
            })}
            {showSearch && (
              <>
                <a href="/hospitals" onClick={(e) => handleNavigation(e, "/hospitals")} className="relative flex items-center gap-2 rounded-2xl px-3 py-3 text-sm font-semibold bg-red-50 text-red-700 ring-1 ring-red-200">
                  <Siren className="w-5 h-5" />Emergency<span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                </a>
                <a href={process.env.NEXT_PUBLIC_HEALTARA_WHATSAPP_NUMBER ? `https://wa.me/${process.env.NEXT_PUBLIC_HEALTARA_WHATSAPP_NUMBER.replace(/\D/g, "")}?text=${encodeURIComponent("Namaste, I need help booking on HealTara")}` : "/search"}
                  target={process.env.NEXT_PUBLIC_HEALTARA_WHATSAPP_NUMBER ? "_blank" : undefined} rel="noreferrer"
                  className="flex items-center gap-2 rounded-2xl px-3 py-3 text-sm font-semibold bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200">
                  <MessageCircle className="w-5 h-5" />WhatsApp Book
                </a>
              </>
            )}
          </div>
          {user && auth && (
            <button onClick={() => { setDrawerOpen(false); auth?.logout(); }} className="mt-3 w-full flex items-center justify-center gap-2 rounded-2xl px-3 py-3 text-sm font-medium text-red-600 bg-red-50">
              <LogOut className="w-4 h-4" />Log Out
            </button>
          )}
        </div>
      </div>
    </nav>
  );
}

/*
=== LEGACY MOBILE NAV (preserved, commented out — do not delete) ===
"use client";

import { Stethoscope, Building2, Home, Search } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useInstantNav } from "../hooks/useInstantNav";

interface MobileBottomNavigationProps {
  currentPath?: string;
  className?: string;
}

export default function MobileBottomNavigation({ 
  currentPath, 
  className = "" 
}: MobileBottomNavigationProps = {}) {
  const pathname = usePathname();
  const router = useRouter();
  const { getNavProps } = useInstantNav();
  const activePath = currentPath || pathname;

  const navItems = [
    {
      href: "/",
      icon: Home,
      label: "Home",
      ariaLabel: "Navigate to home page"
    },
    {
      href: "/doctors",
      icon: Stethoscope,
      label: "Doctors",
      ariaLabel: "Navigate to doctors page"
    },
    {
      href: "/hospitals",
      icon: Building2,
      label: "Hospitals",
      ariaLabel: "Navigate to hospitals page"
    },
    {
      href: "/search",
      icon: Search,
      label: "Search",
      ariaLabel: "Navigate to search page"
    }
  ];

  const isActive = (href: string) => {
    // Special handling for home page
    if (href === "/") {
      return activePath === "/" || activePath === "";
    }
    return activePath === href || activePath?.startsWith(href + "/");
  };

  const handleNavigation = (e: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    e.preventDefault();
    
    // Special handling for Home button - always check for subdomain or microsite path
    if (href === "/" && typeof window !== 'undefined') {
      const currentHost = window.location.hostname;
      const currentPath = window.location.pathname;
      
      console.log('Home clicked - Current host:', currentHost, 'Path:', currentPath);
      
      // Check if we're on a hospital/doctor microsite route (path-based)
      const isOnMicrosite = currentPath.startsWith('/hospital-site/') || 
                           currentPath.startsWith('/site/') || 
                           currentPath.startsWith('/doctor-site/');
      
      // ALWAYS redirect to homepage if on microsite path
      if (isOnMicrosite) {
        console.log('On microsite path, forcing redirect to main homepage');
        // Force full page reload to ensure we leave the microsite
        window.location.href = window.location.origin + '/';
        return;
      }
      
      // For localhost with subdomain simulation (e.g., holaamigo.localhost:3000)
      if (currentHost.includes('.localhost') && currentHost !== 'localhost') {
        // Extract just 'localhost' and navigate there
        const port = window.location.port ? `:${window.location.port}` : '';
        const mainUrl = `${window.location.protocol}//localhost${port}/`;
        console.log('Redirecting from subdomain to main localhost:', mainUrl);
        window.location.href = mainUrl;
        return;
      }
      
      // For production subdomains (e.g., holaamigo.example.com)
      const parts = currentHost.split('.');
      if (parts.length > 2 && parts[0] !== 'www') {
        // We're on a subdomain, navigate to primary domain
        const primaryDomain = parts.slice(-2).join('.');
        const protocol = window.location.protocol;
        const port = window.location.port ? `:${window.location.port}` : '';
        const mainUrl = `${protocol}//${primaryDomain}${port}/`;
        console.log('Redirecting from subdomain to primary domain:', mainUrl);
        window.location.href = mainUrl;
        return;
      }
    }
    
    // For all other navigation, use Next.js router
    console.log('Using router for:', href);
    router.push(href);
  };

  return (
    <nav 
      className={`fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 shadow-lg md:hidden z-50 ${className}`}
      role="navigation"
      aria-label="Mobile bottom navigation"
    >
      <div className="grid grid-cols-4 h-16">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.href);
          
          return (
            <a
              key={item.href}
              href={item.href}
              onClick={(e) => handleNavigation(e, item.href)}
              {...getNavProps(item.href)}
              className={`
                flex flex-col items-center justify-center
                min-h-[44px] min-w-[44px]
                py-2 px-1
                transition-all duration-200 ease-in-out
                active:scale-95 active:opacity-80
                ${active 
                  ? "text-blue-600 bg-blue-50" 
                  : "text-gray-600 hover:text-blue-600 hover:bg-gray-50"
                }
              `}
              aria-label={item.ariaLabel}
              aria-current={active ? "page" : undefined}
              role="link"
              tabIndex={0}
            >
              <Icon 
                className={`
                  w-5 h-5 mb-1
                  transition-transform duration-200
                  ${active ? "scale-110" : ""}
                `}
                aria-hidden="true"
              />
              <span className={`
                text-xs font-medium
                ${active ? "font-semibold" : ""}
              `}>
                {item.label}
              </span>
            </a>
          );
        })}
      </div>
    </nav>
  );
}

=== END LEGACY MOBILE NAV ===
*/
