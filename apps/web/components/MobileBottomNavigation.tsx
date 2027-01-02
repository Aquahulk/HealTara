"use client";

import { Stethoscope, Building2, Home, Search, Menu, X, User, Calendar, Heart, LayoutDashboard, Siren, MessageCircle, LogOut } from "lucide-react";
import { useState, useEffect } from "react";
import { useAuth } from "@/context/AuthContext";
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
  const [drawerOpen, setDrawerOpen] = useState(false);
  let auth: ReturnType<typeof useAuth> | null = null;
  try { auth = useAuth(); } catch { auth = null; }
  const user = auth?.user ?? null;
  useEffect(() => { setDrawerOpen(false); }, [pathname]);
  useEffect(() => {
    document.body.style.overflow = drawerOpen ? "hidden" : "";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setDrawerOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = ""; window.removeEventListener("keydown", onKey); };
  }, [drawerOpen]);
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
      
      // For production subdomains (e.g., holaamigo.healtara.com) only.
      // Never treat deployment hosts (*.vercel.app) as microsite subdomains:
      // heal-tara-web-....vercel.app must go to HealTara homepage '/', not vercel.app.
      const parts = currentHost.split('.');
      const isDeploymentHost = currentHost.endsWith('.vercel.app') || currentHost.endsWith('.onrender.com');
      if (!isDeploymentHost && parts.length > 2 && parts[0] !== 'www') {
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
      <div className="grid grid-cols-5 h-16">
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
        <button type="button" onClick={() => setDrawerOpen(true)} aria-label="Open more menu" aria-expanded={drawerOpen}
          className="flex flex-col items-center justify-center min-h-[44px] py-2 px-1 text-gray-600 hover:text-blue-600 transition active:scale-95">
          <Menu className="w-5 h-5 mb-1" aria-hidden="true" />
          <span className="text-xs font-medium">More</span>
        </button>
      </div>

      {/* Drawer */}
      <div className={`fixed inset-0 z-[60] md:hidden transition ${drawerOpen ? "pointer-events-auto" : "pointer-events-none"}`} aria-hidden={!drawerOpen}>
        <div onClick={() => setDrawerOpen(false)} className={`absolute inset-0 bg-black/50 transition-opacity duration-300 ${drawerOpen ? "opacity-100" : "opacity-0"}`} />
        <div role="dialog" aria-label="More menu"
          className={`absolute bottom-0 left-0 right-0 bg-white rounded-t-3xl shadow-2xl p-5 pb-8 transition-transform duration-300 ease-out ${drawerOpen ? "translate-y-0" : "translate-y-full"}`}>
          <div className="flex items-center gap-3 mb-4">
            <span className="w-11 h-11 rounded-full bg-gradient-to-br from-teal-400 to-blue-600 flex items-center justify-center text-white font-bold">
              {user ? user.email.charAt(0).toUpperCase() : <User className="w-5 h-5" />}
            </span>
            <div className="flex-1 min-w-0">
              <p className="font-semibold truncate">{user ? user.email : "Welcome to HealTara"}</p>
              <p className="text-xs text-gray-500">{user ? user.role.replace("_", " ") : "Sign in for bookings & records"}</p>
            </div>
            <button onClick={() => setDrawerOpen(false)} aria-label="Close menu" className="p-2 rounded-full hover:bg-gray-100"><X className="w-5 h-5" /></button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {[
              { href: user ? "/dashboard" : "/login", icon: LayoutDashboard, label: user ? "Dashboard" : "Sign In" },
              { href: "/dashboard?tab=appointments", icon: Calendar, label: "My Bookings" },
              { href: "/saved", icon: Heart, label: "Saved" },
              { href: user ? "/dashboard/profile" : "/register", icon: User, label: user ? "Profile & Family" : "Register" },
            ].map((item) => {
              const Icon = item.icon;
              const active = isActive(item.href.split("?")[0]);
              return (
                <a key={item.label} href={item.href} onClick={(e) => handleNavigation(e, item.href)}
                  className={`flex items-center gap-2 rounded-2xl px-3 py-3 text-sm font-medium transition active:scale-[0.98] ${active ? "bg-blue-50 text-blue-700 ring-1 ring-blue-200" : "bg-gray-50 text-gray-700"}`}>
                  <Icon className="w-5 h-5" />{item.label}
                </a>
              );
            })}
            <a href="/hospitals" onClick={(e) => handleNavigation(e, "/hospitals")}
              className="relative flex items-center gap-2 rounded-2xl px-3 py-3 text-sm font-semibold bg-red-50 text-red-700 ring-1 ring-red-200">
              <Siren className="w-5 h-5" />Emergency
              <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-red-500 animate-pulse" />
            </a>
            <a href={process.env.NEXT_PUBLIC_HEALTARA_WHATSAPP_NUMBER ? `https://wa.me/${process.env.NEXT_PUBLIC_HEALTARA_WHATSAPP_NUMBER.replace(/\D/g, "")}?text=${encodeURIComponent("Namaste, I need help booking on HealTara")}` : "/search"}
              target={process.env.NEXT_PUBLIC_HEALTARA_WHATSAPP_NUMBER ? "_blank" : undefined} rel="noreferrer"
              className="flex items-center gap-2 rounded-2xl px-3 py-3 text-sm font-semibold bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200">
              <MessageCircle className="w-5 h-5" />WhatsApp Book
            </a>
          </div>
          {user && auth && (
            <button onClick={() => { setDrawerOpen(false); auth?.logout(); }}
              className="mt-3 w-full flex items-center justify-center gap-2 rounded-2xl px-3 py-3 text-sm font-medium text-red-600 bg-red-50">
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
