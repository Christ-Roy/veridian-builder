'use client';

import type { ReactNode } from 'react';
import { createContext, useContext, useState } from 'react';

/** Ouverture de la fenêtre de connexion. La connexion elle-même passe par le Hub (lib/auth/connexion-client.ts). */
interface AuthContextType {
    isAuthModalOpen: boolean;
    setIsAuthModalOpen: (open: boolean) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
    const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);

    return (
        <AuthContext.Provider value={{ isAuthModalOpen, setIsAuthModalOpen }}>
            {children}
        </AuthContext.Provider>
    );
};

export const useAuthContext = () => {
    const context = useContext(AuthContext);
    if (context === undefined) {
        throw new Error('useAuthContext must be used within a AuthProvider');
    }
    return context;
};
