package hello;

import org.apereo.portal.soffit.model.v1_0.Bearer;
import org.apereo.portal.soffit.renderer.SoffitApplication;
import org.apereo.portal.soffit.renderer.SoffitModelAttribute;
import org.apereo.portal.soffit.service.AbstractJwtService;
import org.apereo.portal.soffit.service.JwtEncryptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.PropertySource;
import org.springframework.core.env.Environment;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;
import org.springframework.web.servlet.support.AbstractAnnotationConfigDispatcherServletInitializer;

/**
 * The application of docs/developer/soffits/minimal_soffit.md in uPortal, started by Tomcat where
 * the page uses Spring Boot. It reads the keys of the tokens from the portal's own settings.
 */
public class HelloSoffit extends AbstractAnnotationConfigDispatcherServletInitializer {

    @EnableWebMvc
    @SoffitApplication
    @PropertySource(
            value = {
                "file:${portal.home}/global.properties",
                "file:${portal.home}/uPortal.properties"
            },
            ignoreResourceNotFound = true)
    public static class Application {

        @Autowired private Environment settings;

        @SoffitModelAttribute("greeting")
        public String greet(Bearer bearer) {
            return "Hello " + bearer.getUsername();
        }

        /** Whether the portal's settings have keys. */
        @SoffitModelAttribute("keys")
        public String keys() {
            return settings.getProperty(AbstractJwtService.SIGNATURE_KEY_PROPERTY) != null
                            && settings.getProperty(JwtEncryptor.ENCRYPTION_PASSWORD_PROPERTY)
                                    != null
                    ? "configured"
                    : "missing";
        }
    }

    @Override
    protected Class<?>[] getRootConfigClasses() {
        return null;
    }

    @Override
    protected Class<?>[] getServletConfigClasses() {
        return new Class<?>[] {Application.class};
    }

    @Override
    protected String[] getServletMappings() {
        return new String[] {"/"};
    }
}
