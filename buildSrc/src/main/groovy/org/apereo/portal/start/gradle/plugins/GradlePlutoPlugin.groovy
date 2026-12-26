package org.apereo.portal.start.gradle.plugins

import org.apache.pluto.util.assemble.Assembler
import org.apache.pluto.util.assemble.AssemblerConfig
import org.apache.pluto.util.assemble.AssemblerFactory
import org.gradle.api.Project
import org.gradle.api.Plugin

class GradlePlutoPlugin implements Plugin<Project> {
    @Override
    void apply(Project project) {
        File destinationDir = project.layout.buildDirectory.dir('pluto').get().asFile
        File archiveOutput = new File(destinationDir, "${project.name}.war")

        project.task('plutoAssemble') {
            dependsOn project.tasks.war
            // Without these the assembler rewrites the WAR on every run, and jakartaWar then
            // transforms it again:  some 30 s of a dataInit on a deployed checkout
            inputs.files(project.configurations.war.artifacts.files)
            outputs.file(archiveOutput)
            doLast {
                File archiveSource = project.configurations.war.artifacts.files.iterator().next()

                logger.lifecycle("Processing archive ${archiveSource.getName()} " +
                        "into destination directory ${destinationDir.getPath()} " +
                        "with the Apache Pluto Assembler")

                destinationDir.mkdirs()

                AssemblerConfig config = new AssemblerConfig()
                config.setSource(archiveSource)
                config.setDestination(archiveOutput)
                Assembler assembler = AssemblerFactory.getFactory().createAssembler(config)
                assembler.assemble(config)
            }
        }
        project.configurations {
            pluto {}
        }
        project.artifacts {
            pluto archiveOutput
        }
        project.tasks.assemble.dependsOn 'plutoAssemble'
    }
}
