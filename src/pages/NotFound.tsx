import { useLocation, Link } from "react-router-dom";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";

const NotFound = () => {
  const location = useLocation();
  const isJambWorkspace = location.pathname === "/jamb" || location.pathname.startsWith("/jamb/");

  useEffect(() => {
    console.error("404 Error: User attempted to access non-existent route:", location.pathname);
  }, [location.pathname]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted">
      <div className="text-center space-y-4">
        <h1 className="text-4xl font-bold">404</h1>
        <p className="text-xl text-muted-foreground">Oops! Page not found</p>
        <Button asChild>
          {/* Stay in the workspace the student came from — a lost JAMB route
              must not dump them into the JUPEB home. */}
          <Link to={isJambWorkspace ? "/jamb" : "/"}>Return to Home</Link>
        </Button>
      </div>
    </div>
  );
};

export default NotFound;
